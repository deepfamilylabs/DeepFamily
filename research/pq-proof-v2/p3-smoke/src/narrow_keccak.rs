//! Research-only sequential SHA3-512 AIR. Standard Keccak-f round semantics,
//! no new hash primitive. This unaudited application AIR must never receive
//! real secrets or be used as a production proof verifier.
use std::borrow::Cow;
use p3_air::{Air,AirBuilder,BaseAir,WindowAccess};
use p3_challenger::{HashChallenger,SerializingChallenger64};
use p3_commit::ExtensionMmcs;
use p3_dft::Radix2DitParallel;
use p3_field::{PrimeCharacteristicRing,extension::BinomialExtensionField};
use p3_fri::{FriParameters,HidingFriPcs};
use p3_goldilocks::Goldilocks;
use p3_keccak_air::RC;
use p3_matrix::dense::RowMajorMatrix;
use p3_merkle_tree::MerkleTreeHidingMmcs;
use p3_symmetric::{CompressionFunctionFromHasher,SerializingHasher};
use p3_uni_stark::{Proof,StarkConfig,prove,verify};
use rand::{SeedableRng,rngs::StdRng};
use super::sha3_preimage::{DIGEST,padded_state};
use super::wide_parameters::Hash512;

type V=Goldilocks;
type C=BinomialExtensionField<V,5>;

const LANES:usize=31; // A[25], C[5], temporary/carry[1]
const TEMP:usize=30;
const WORDS:usize=2*LANES; // each 64-bit lane is two canonical u32 words
const WIDTH:usize=WORDS+128; // two 64-bit operand decompositions
const ROWS:usize=4096;
const DEGREE_BITS:usize=13; // 4096 trace rows with hiding PCS
const A_SEL:usize=0;
const B_SEL:usize=LANES;
const D_SEL:usize=2*LANES;
const XOR:usize=3*LANES;
const AND_NOT:usize=XOR+1;
const SWAP:usize=XOR+2;
const CONST_LO:usize=XOR+3;
const CONST_HI:usize=XOR+4;
const ROT_LO:usize=XOR+5;
const ROT_HI:usize=ROT_LO+64;
const PERIODIC:usize=ROT_HI+64;

#[derive(Clone,Copy,Debug)]
enum Op{Copy,Xor,AndNot,Rot(u32),RotSwap(u32),XorConst(u64)}
#[derive(Clone,Copy,Debug)]
struct Inst{op:Op,a:usize,b:usize,d:usize}
fn lane(x:usize,y:usize)->usize{x+5*y}
fn instr(op:Op,a:usize,b:usize,d:usize)->Inst{Inst{op,a,b,d}}
fn program()->Vec<Inst>{
    let mut p=Vec::new();
    for rc in RC{
        // theta: column parities, then D[x] applied to each state lane.
        for x in 0..5{
            p.push(instr(Op::Copy,lane(x,0),0,25+x));
            for y in 1..5{p.push(instr(Op::Xor,25+x,lane(x,y),25+x));}
        }
        for x in 0..5{
            p.push(instr(Op::Rot(1),25+(x+1)%5,0,TEMP));
            p.push(instr(Op::Xor,TEMP,25+(x+4)%5,TEMP));
            for y in 0..5{p.push(instr(Op::Xor,lane(x,y),TEMP,lane(x,y)));}
        }
        // rho/pi: FIPS 202 triangular rotation sequence on the 24-lane
        // permutation cycle. Lane (0,0) is fixed. A carry preserves the
        // original destination before it is overwritten.
        p.push(instr(Op::Copy,1,0,TEMP));
        let (mut x,mut y)=(1,0);
        for t in 0..24{
            let (nx,ny)=(y,(2*x+3*y)%5);
            let rotation=((t+1)*(t+2)/2%64) as u32;
            p.push(instr(Op::RotSwap(rotation),TEMP,lane(nx,ny),lane(nx,ny)));
            (x,y)=(nx,ny);
        }
        assert_eq!((x,y),(1,0));
        // chi: snapshot the five old row lanes before changing any lane.
        for y in 0..5{
            for x in 0..5{p.push(instr(Op::Copy,lane(x,y),0,25+x));}
            for x in 0..5{
                p.push(instr(Op::AndNot,25+(x+1)%5,25+(x+2)%5,TEMP));
                p.push(instr(Op::Xor,25+x,TEMP,lane(x,y)));
            }
        }
        p.push(instr(Op::XorConst(rc),0,0,0));
    }
    assert_eq!(p.len(),3864);
    // One complete permutation only. The remaining rows copy A[0] to
    // itself; all registers must stutter. Include an output row.
    p.resize(ROWS,instr(Op::Copy,0,0,0));
    p
}
fn halves(w:u64)->[V;2]{[V::from_u32(w as u32),V::from_u32((w>>32) as u32)]}
fn public(digest:[u8;64])->[V;16]{
    core::array::from_fn(|i|V::from_u32(u32::from_le_bytes(digest[4*i..4*i+4].try_into().unwrap())))
}
struct NarrowAir{periodic:Vec<Vec<V>>}
impl NarrowAir{
    fn new()->Self{
        let mut table=vec![vec![V::ZERO;ROWS];PERIODIC];
        for (row,i) in program().into_iter().enumerate(){
            table[A_SEL+i.a][row]=V::ONE;
            table[D_SEL+i.d][row]=V::ONE;
            if let Op::XorConst(w)=i.op{
                // For constant XOR the B selectors are all zero; the
                // public round constant is the only second operand.
                let [lo,hi]=halves(w);table[CONST_LO][row]=lo;table[CONST_HI][row]=hi;
                table[XOR][row]=V::ONE;
            }else{
                table[B_SEL+i.b][row]=V::ONE;
                let rot=match i.op{
                    Op::Copy=>Some(0),
                    Op::Rot(r)=>Some(r),
                    Op::RotSwap(r)=>{table[SWAP][row]=V::ONE;Some(r)},
                    Op::Xor=>{table[XOR][row]=V::ONE;None},
                    Op::AndNot=>{table[AND_NOT][row]=V::ONE;None},
                    Op::XorConst(_)=>unreachable!(),
                };
                // Each input bit contributes to exactly one rotated bit,
                // encoded as weight 2^j in the correct 32-bit output half.
                if let Some(r)=rot{
                    for bit in 0..64{
                        let out=(bit+r as usize)%64;
                        let col=if out<32{ROT_LO+bit}else{ROT_HI+bit};
                        table[col][row]=V::from_u64(1u64<<(out%32));
                    }
                }
            }
        }
        Self{periodic:table}
    }
}
impl BaseAir<V> for NarrowAir{
    fn width(&self)->usize{WIDTH}
    fn num_public_values(&self)->usize{16}
    fn num_periodic_columns(&self)->usize{PERIODIC}
    fn periodic_columns(&self)->Cow<'_,[Vec<V>]>{Cow::Borrowed(&self.periodic)}
}
impl<AB:AirBuilder<F=V>> Air<AB> for NarrowAir{
    fn eval(&self,b:&mut AB){
        let main=b.main();
        let local=main.current_slice();
        let next=main.next_slice();
        let sel:Vec<AB::Expr>=b.periodic_values().iter().map(|&x|x.into()).collect();
        let a=&local[WORDS..WORDS+64];
        let c=&local[WORDS+64..WIDTH];
        for &bit in a{b.assert_bool(bit);}
        for &bit in c{b.assert_bool(bit);}
        // The first nine lanes comprise a single SHA3-512 rate block, and
        // all remaining lanes are capacity = zero. Exactly lanes 2..5 carry
        // the 32 private bytes. All scratch registers start at zero.
        let fixed=padded_state([0;32]);
        for j in 0..LANES{
            if (2..6).contains(&j){continue}
            let pair=halves(if j<25{fixed[j]}else{0});
            for h in 0..2{b.when_first_row().assert_eq(local[2*j+h],AB::Expr::from(pair[h]));}
        }
        // No witness-selected instructions or memory addresses. Every operand
        // is tied to the selected register by the fixed verifier schedule.
        for h in 0..2{
            let mut aval=AB::Expr::ZERO;
            let mut bval=sel[CONST_LO+h].clone();
            for j in 0..LANES{
                aval+=sel[A_SEL+j].clone()*local[2*j+h];
                bval+=sel[B_SEL+j].clone()*local[2*j+h];
            }
            let aw:AB::Expr=(0..32).map(|k|AB::Expr::from(a[h*32+k])*AB::Expr::from_u64(1u64<<k)).sum();
            let bw:AB::Expr=(0..32).map(|k|AB::Expr::from(c[h*32+k])*AB::Expr::from_u64(1u64<<k)).sum();
            b.assert_eq(aval,aw);
            b.assert_eq(bval,bw.clone());
            let mut xor=AB::Expr::ZERO;
            let mut andnot=AB::Expr::ZERO;
            for k in 0..32{
                let x:AB::Expr=a[h*32+k].into();
                let y:AB::Expr=c[h*32+k].into();
                let w=AB::Expr::from_u64(1u64<<k);
                xor+=(x.clone()+y.clone()-AB::Expr::TWO*x.clone()*y.clone())*w.clone();
                andnot+=(AB::Expr::ONE-x)*y*w;
            }
            let rot:AB::Expr=(0..64).map(|k|sel[(if h==0{ROT_LO}else{ROT_HI})+k].clone()*a[k]).sum();
            let out=rot+sel[XOR].clone()*xor+sel[AND_NOT].clone()*andnot;
            for j in 0..LANES{
                let idx=2*j+h;
                let cur:AB::Expr=local[idx].into();
                let mut expected=cur.clone()+sel[D_SEL+j].clone()*(out.clone()-cur.clone());
                // Rho/Pi swap must copy the old destination into the carry
                // while the destination receives the rotated old carry.
                if j==TEMP{expected+=sel[SWAP].clone()*(bw.clone()-cur);}
                b.when_transition().assert_eq(next[idx],expected);
            }
        }
        let vals:[AB::PublicVar;16]=b.public_values().try_into().unwrap();
        // The hash squeeze is exactly the first 64 bytes / sixteen canonical
        // u32 words after the full 24-round permutation. The verifier builds
        // these values from an exact [u8;64] (never accepts noncanonical limbs).
        for i in 0..16{b.when_last_row().assert_eq(local[i],vals[i]);}
    }
}
fn trace(input:[u64;25])->(RowMajorMatrix<V>,[u8;64]){
    let mut regs=[0u64;LANES];regs[..25].copy_from_slice(&input);
    let mut data=Vec::with_capacity(ROWS*WIDTH);
    for i in program(){
        let x=regs[i.a];
        let y=if let Op::XorConst(w)=i.op{w}else{regs[i.b]};
        for w in regs{data.extend(halves(w));}
        for w in [x,y]{for k in 0..64{data.push(V::from_u8(((w>>k)&1) as u8));}}
        let out=match i.op{
            Op::Copy=>x,
            Op::Xor|Op::XorConst(_)=>x^y,
            Op::AndNot=>!x&y,
            Op::Rot(r)|Op::RotSwap(r)=>x.rotate_left(r),
        };
        regs[i.d]=out;
        if let Op::RotSwap(_)=i.op{regs[TEMP]=y;}
    }
    let digest=core::array::from_fn(|i|regs[i/8].to_le_bytes()[i%8]);
    (RowMajorMatrix::new(data,WIDTH),digest)
}

type HF=SerializingHasher<Hash512<0>>;
type Compress=CompressionFunctionFromHasher<Hash512<1>,2,8>;
type MMCS=MerkleTreeHidingMmcs<V,u64,HF,Compress,StdRng,2,8,5>;
type Ext=ExtensionMmcs<V,C,MMCS>;
type Pcs=HidingFriPcs<V,Radix2DitParallel<V>,MMCS,Ext,StdRng>;
type Challenger=SerializingChallenger64<V,HashChallenger<u8,Hash512<2>,64>>;
type Config=StarkConfig<Pcs,C,Challenger>;
fn config(seed:[u8;32],arity:usize)->Config{
    let mut root=StdRng::from_seed(seed);
    let mmcs=MMCS::new(HF::new(Hash512::<0>),Compress::new(Hash512::<1>),0,StdRng::from_rng(&mut root));
    let fri=FriParameters{log_blowup:4,log_final_poly_len:2,max_log_arity:arity,num_queries:128,
        batch_proof_of_work_bits:0,commit_proof_of_work_bits:0,query_proof_of_work_bits:0,
        mmcs:Ext::new(mmcs.clone())};
    #[cfg(test)]
    {
        use p3_air::symbolic::AirLayout;
        use p3_field::coset::TwoAdicMultiplicativeCoset;
        use p3_uni_stark::{ConjecturedSecurity,OpeningShape,ProvenSecurity,StarkSecurityParams};
        let air=NarrowAir::new();
        let params=StarkSecurityParams::from_air::<V,C,_>(fri.security_regime(),&air,AirLayout::from_air::<V>(&air),
            TwoAdicMultiplicativeCoset::new(V::ONE,ROWS.ilog2() as usize).unwrap(),
            319,256,2,OpeningShape::hiding(5),fri.grinding_sites());
        let proven=ProvenSecurity::compute_from_proof(DEGREE_BITS,&params);
        let conjectured=ConjecturedSecurity::compute_from_params(&params,DEGREE_BITS);
        println!("narrow symbolic constraints={} degree={} batched={} UDR={} LDR={} conjectured={}",
            params.num_constraints,params.air_max_constraint_degree,params.num_batched_functions,
            proven.unique_decoding_bits,proven.list_decoding_bits,conjectured.security_bits);
    }
    let pcs=Pcs::new(Radix2DitParallel::default(),mmcs,fri,5,StdRng::from_rng(&mut root));
    Config::new(pcs,Challenger::new(HashChallenger::new(vec![],Hash512::<2>)))
}
fn run(seed:[u8;32],arity:usize)->Result<(usize,usize),String>{
    let air=NarrowAir::new();
    let cfg=config(seed,arity);
    let (matrix,digest)=trace(padded_state(core::array::from_fn(|i|i as u8)));
    if digest!=DIGEST{return Err("independent SHA3 fixture mismatch".into())}
    let p=public(DIGEST);
    let proof=prove(&cfg,&air,matrix,&p).map_err(|e|format!("prove: {e:?}"))?;
    let accepted=|proof:&Proof<Config>,digest:[u8;64]|proof.degree_bits==DEGREE_BITS
        &&verify(&cfg,&air,proof,&public(digest)).is_ok();
    let bytes=postcard::to_allocvec(&proof).map_err(|e|format!("serialize: {e:?}"))?;
    #[cfg(test)]
    println!("narrow parts arity={} commitments={} opened_values={} opening_proof={}",
        arity,postcard::to_allocvec(&proof.commitments).unwrap().len(),
        postcard::to_allocvec(&proof.opened_values).unwrap().len(),
        postcard::to_allocvec(&proof.opening_proof).unwrap().len());
    let mut decoded:Proof<Config>=postcard::from_bytes(&bytes).map_err(|e|format!("decode: {e:?}"))?;
    if !accepted(&decoded,DIGEST){return Err(format!("valid proof rejected at degree {}",decoded.degree_bits));}
    for idx in [0,63]{
        let mut changed=DIGEST;changed[idx]^=1;
        if accepted(&decoded,changed){return Err("mutated digest accepted".into());}
    }
    decoded.degree_bits-=1;
    if accepted(&decoded,DIGEST){return Err("short trace accepted".into());}
    Ok((bytes.len(),bytes.iter().filter(|&&x|x==0).count()))
}
#[unsafe(no_mangle)]
pub extern "C" fn p3_narrow_fixture(arity:u32,a:u32,b:u32,c:u32,d:u32,e:u32,f:u32,g:u32,h:u32)->u64{
    if !(1..=3).contains(&arity){return 0}
    let mut seed=[0u8;32];
    for(i,w)in[a,b,c,d,e,f,g,h].into_iter().enumerate(){seed[i*4..i*4+4].copy_from_slice(&w.to_le_bytes());}
    if let Ok((size,zeros))=run(seed,arity as usize){((size as u64)<<32)|(zeros as u64)}else{0}
}
#[cfg(test)]
mod tests{
    use super::*;
    use p3_air::check_all_constraints;
    use p3_keccak::KeccakF;
    use p3_symmetric::Permutation;
    use tiny_keccak::{Hasher,Sha3};
    #[test]
    fn compare_independent_standard_vectors_and_constraints(){
        let air=NarrowAir::new();
        for secret in [core::array::from_fn(|i|i as u8),[255;32],[0;32]]{
            let mut hasher=Sha3::v512();
            hasher.update(b"DF-PQ-SHA3-512!!");hasher.update(&secret);
            let mut expected=[0u8;64];hasher.finalize(&mut expected);
            let(t,d)=trace(padded_state(secret));
            assert_eq!(d,expected);
            let report=check_all_constraints(&air,&t,&public(d),Some(1));
            assert!(report.is_ok(),"{report:?}");
        }
    }
    #[test]
    fn full_permutation_cross_check(){
        use p3_field::PrimeField64;
        use rand::RngExt;
        let mut rng=StdRng::seed_from_u64(9);
        for _ in 0..12{
            let input=core::array::from_fn(|_|rng.random::<u64>());
            let mut expected=input;KeccakF{}.permute_mut(&mut expected);
            let(t,_)=trace(input);
            let last=&t.values[(ROWS-1)*WIDTH..ROWS*WIDTH];
            let actual:[u64;25]=core::array::from_fn(|i|last[2*i].as_canonical_u64()|(last[2*i+1].as_canonical_u64()<<32));
            assert_eq!(actual,expected);
        }
    }
    #[test]
    fn reject_malformed_padding_and_trace(){
        let air=NarrowAir::new();
        for (word,bit) in [(0,0),(6,0),(8,63),(9,0),(24,42)]{
            let mut bad=padded_state([7;32]);bad[word]^=1u64<<bit;
            let mut result=bad;KeccakF{}.permute_mut(&mut result);
            let d=core::array::from_fn(|i|result[i/8].to_le_bytes()[i%8]);
            let(t,computed)=trace(bad);assert_eq!(d,computed);
            assert!(!check_all_constraints(&air,&t,&public(d),Some(1)).is_ok());
        }
        let(mut t,d)=trace(padded_state([7;32]));
        t.values[123*WIDTH+17]+=V::ONE; // invalid register transition
        assert!(!check_all_constraints(&air,&t,&public(d),Some(1)).is_ok());
        let(mut t,d)=trace(padded_state([7;32]));
        t.values[WORDS]=V::TWO; // non-boolean operand decomposition
        assert!(!check_all_constraints(&air,&t,&public(d),Some(1)).is_ok());
        let(t,_)=trace(padded_state([8;32]));
        assert!(!check_all_constraints(&air,&t,&public(d),Some(1)).is_ok());
    }
    #[test]
    fn prove_narrow_sha3(){
        for arity in [1,2,3] {
            let start=std::time::Instant::now();
            let (bytes,zeros)=run([33;32],arity).expect("narrow SHA3-512 proof");
            println!("narrow SHA3 width={WIDTH} rows={ROWS} periodic={PERIODIC} arity={arity} bytes={bytes} zeros={zeros} elapsed_ms={}",start.elapsed().as_millis());
        }
    }
}
