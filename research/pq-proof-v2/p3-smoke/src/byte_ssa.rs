//! Research-only static single-assignment byte dataflow for SHA3-512.
//! Each unique written byte has a verifier-fixed ID and consumption count.
//! A local LogUp interaction binds every read (ID,value) to that unique
//! write. The program, counts, addresses and operations are not chosen by
//! the witness. This unaudited construction is NOT a production privacy proof.
use std::borrow::Cow;
use p3_air::{Air,AirBuilder,BaseAir,PermutationAirBuilder,WindowAccess};
use p3_batch_stark::{ProverData,StarkInstance,prove_batch,verify_batch};
use p3_batch_stark::proof::BatchProof;
use p3_challenger::{HashChallenger,SerializingChallenger64};
use p3_commit::ExtensionMmcs;
use p3_dft::Radix2DitParallel;
use p3_field::{PrimeCharacteristicRing,extension::BinomialExtensionField};
use p3_fri::{FriParameters,HidingFriPcs};
use p3_goldilocks::Goldilocks;
use p3_keccak_air::RC;
use p3_lookup::{Count,InteractionBuilder};
use p3_matrix::dense::RowMajorMatrix;
use p3_merkle_tree::MerkleTreeHidingMmcs;
use p3_symmetric::{CompressionFunctionFromHasher,SerializingHasher};
use p3_uni_stark::StarkConfig;
use rand::{SeedableRng,rngs::StdRng};
use super::sha3_preimage::{DIGEST,padded_state};
use super::wide_parameters::Hash512;

type V=Goldilocks;
type C=BinomialExtensionField<V,5>;
const WIDTH:usize=25;
const ROWS:usize=32768;
const DEGREE:usize=16; // 2^15 rows doubled by ZK PCS
const A:usize=0;
const B:usize=1;
const OUT:usize=2;
const ID_A:usize=3;
const ID_B:usize=4;
const ID_OUT:usize=5;
const COUNT_A:usize=6;
const COUNT_B:usize=7;
const COUNT_OUT:usize=8;
const BITS_A:usize=9;
const BITS_B:usize=17;
// The following verifier-owned periodic columns are not proof-controlled.
const P_ID_A:usize=0;
const P_ID_B:usize=1;
const P_ID_OUT:usize=2;
const P_COUNT_A:usize=3;
const P_COUNT_B:usize=4;
const P_COUNT_OUT:usize=5;
const P_COPY:usize=6;
const P_XOR:usize=7;
const P_ANDNOT:usize=8;
const P_FIXED_A:usize=9;
const P_CONST_A:usize=10;
const P_CONST_B:usize=11;
const P_ROTA:usize=12;
const P_ROTB:usize=20;
const P_PUBLIC:usize=28; // 32 public u16 output selectors
const PERIODIC:usize=60;
const MAX_COUNT:u32=65536; // actual graph counts checked against this bound; total bound < p
type Lane=[usize;8];
#[derive(Clone,Copy,Debug)]
enum Op{Init(usize),Xor,AndNot,Rotate(u8),XorConst(u8),Public(usize),Pad}
#[derive(Clone,Copy,Debug)]
struct Node{op:Op,a:Option<usize>,b:Option<usize>}
#[derive(Clone)]
struct Program{nodes:Vec<Node>,counts:Vec<u32>,output:[usize;64]}
fn node(nodes:&mut Vec<Node>,op:Op,a:Option<usize>,b:Option<usize>)->usize{
    let id=nodes.len();nodes.push(Node{op,a,b});id
}
fn binary(nodes:&mut Vec<Node>,op:Op,a:Lane,b:Lane)->Lane{
    core::array::from_fn(|i|node(nodes,op,Some(a[i]),Some(b[i])))
}
fn rotate(nodes:&mut Vec<Node>,a:Lane,r:usize)->Lane{
    core::array::from_fn(|i|{
        let start=(8*i+64-r%64)%64;
        let (j,shift)=(start/8,start%8);
        if shift==0{a[j]}else{node(nodes,Op::Rotate(shift as u8),Some(a[j]),Some(a[(j+1)%8]))}
    })
}
fn at(x:usize,y:usize)->usize{x+5*y}
fn program()->Program{
    let mut nodes=Vec::new();
    let mut regs:[Lane;25]=core::array::from_fn(|j|core::array::from_fn(|k|node(&mut nodes,Op::Init(j*8+k),None,None)));
    for rc in RC{
        // theta
        let mut c=[regs[0];5];
        for x in 0..5{
            c[x]=regs[at(x,0)];
            for y in 1..5{c[x]=binary(&mut nodes,Op::Xor,c[x],regs[at(x,y)]);}
        }
        for x in 0..5{
            let r=rotate(&mut nodes,c[(x+1)%5],1);
            let d=binary(&mut nodes,Op::Xor,r,c[(x+4)%5]);
            for y in 0..5{let k=at(x,y);regs[k]=binary(&mut nodes,Op::Xor,regs[k],d);}
        }
        // rho/pi. Copies and swaps are immutable SSA aliases, not witness
        // assignments; each rotated byte is either an alias or a constrained node.
        let (mut x,mut y)=(1,0);
        let mut carry=regs[1];
        for t in 0..24{
            let(nx,ny)=(y,(2*x+3*y)%5);
            let next=at(nx,ny);
            let old=regs[next];
            regs[next]=rotate(&mut nodes,carry,(t+1)*(t+2)/2%64);
            carry=old;(x,y)=(nx,ny);
        }
        assert_eq!((x,y),(1,0));
        // chi. Snapshot every old row before assigning new values.
        for y in 0..5{
            let old:[Lane;5]=core::array::from_fn(|x|regs[at(x,y)]);
            for x in 0..5{
                let t=binary(&mut nodes,Op::AndNot,old[(x+1)%5],old[(x+2)%5]);
                regs[at(x,y)]=binary(&mut nodes,Op::Xor,old[x],t);
            }
        }
        // iota. Constant bytes are fixed by the schedule.
        let bytes=rc.to_le_bytes();
        for (i,b) in bytes.into_iter().enumerate(){
            if b!=0{regs[0][i]=node(&mut nodes,Op::XorConst(b),Some(regs[0][i]),None);}
        }
    }
    let output=core::array::from_fn(|i|regs[i/8][i%8]);
    // Pair canonical bytes into the same full 512-bit ordered u16 public
    // digest used by the existing wide AIR.
    for i in 0..32{node(&mut nodes,Op::Public(i),Some(output[2*i]),Some(output[2*i+1]));}
    assert!(nodes.len()<ROWS);
    nodes.resize(ROWS,Node{op:Op::Pad,a:None,b:None});
    let mut counts=vec![0u32;ROWS];
    for (row,n) in nodes.iter().enumerate(){
        for id in [n.a,n.b].into_iter().flatten(){
            assert!(id<row,"SSA reads only previous writes");
            assert!(!matches!(nodes[id].op,Op::Pad|Op::Public(_)));
            counts[id]+=1;
            assert!(counts[id]<=MAX_COUNT);
        }
    }
    Program{nodes,counts,output}
}
fn public(d:[u8;64])->Vec<V>{d.chunks_exact(2).map(|x|V::from_u16(u16::from_le_bytes(x.try_into().unwrap()))).collect()}
#[derive(Clone)]
struct ByteAir{periodic:Vec<Vec<V>>,prog:Program}
impl ByteAir{
    fn new()->Self{
        let prog=program();
        let mut p=vec![vec![V::ZERO;ROWS];PERIODIC];
        let fixed=padded_state([0;32]);
        for (i,n) in prog.nodes.iter().enumerate(){
            for (col,count,id) in [(P_ID_A,P_COUNT_A,n.a),(P_ID_B,P_COUNT_B,n.b)]{
                if let Some(id)=id{p[col][i]=V::from_usize(id);p[count][i]=V::ONE;}
            }
            p[P_ID_OUT][i]=V::from_usize(i);
            p[P_COUNT_OUT][i]=V::from_u32(prog.counts[i]);
            match n.op{
                Op::Init(k)=>{
                    p[P_COPY][i]=V::ONE;
                    if !(16..48).contains(&k){
                        p[P_FIXED_A][i]=V::ONE;
                        p[P_CONST_A][i]=V::from_u8(fixed[k/8].to_le_bytes()[k%8]);
                    }
                },
                Op::Xor=>p[P_XOR][i]=V::ONE,
                Op::AndNot=>p[P_ANDNOT][i]=V::ONE,
                Op::XorConst(k)=>{p[P_XOR][i]=V::ONE;p[P_CONST_B][i]=V::from_u8(k);},
                Op::Rotate(shift)=>{
                    let s=usize::from(shift);
                    // (a >> s) | (b << (8-s)), reduced to one byte.
                    for j in s..8{p[P_ROTA+j][i]=V::from_u16(1u16<<(j-s));}
                    for j in 0..s{p[P_ROTB+j][i]=V::from_u16(1u16<<(8-s+j));}
                },
                Op::Public(j)=>p[P_PUBLIC+j][i]=V::ONE,
                Op::Pad=>{p[P_FIXED_A][i]=V::ONE;},
            }
        }
        Self{periodic:p,prog}
    }
    fn trace(&self,input:[u64;25])->(RowMajorMatrix<V>,[u8;64]){
        self.trace_with_bad_read(input,None)
    }
    fn trace_with_bad_read(&self,input:[u64;25],bad_read:Option<usize>)->(RowMajorMatrix<V>,[u8;64]){
        let mut memory=vec![0u8;ROWS];
        let mut data=Vec::with_capacity(ROWS*WIDTH);
        for (i,n) in self.prog.nodes.iter().enumerate(){
            let mut a=match n.op{Op::Init(k)=>input[k/8].to_le_bytes()[k%8],_=>n.a.map_or(0,|id|memory[id])};
            // Adversarial test only: change one read, recompute that operation
            // and all later outputs so ordinary local arithmetic remains valid.
            if bad_read==Some(i){assert!(n.a.is_some());a^=1;}
            let b=match n.op{Op::XorConst(c)=>c,_=>n.b.map_or(0,|id|memory[id])};
            let out=match n.op{
                Op::Init(_)=>a,
                Op::Xor|Op::XorConst(_)=>a^b,
                Op::AndNot=>!a&b,
                Op::Rotate(s)=>(a>>s)|(b<<(8-s)),
                Op::Public(_)|Op::Pad=>0,
            };
            memory[i]=out;
            data.extend([V::from_u8(a),V::from_u8(b),V::from_u8(out),
                V::from_usize(n.a.unwrap_or(0)),V::from_usize(n.b.unwrap_or(0)),V::from_usize(i),
                V::from_bool(n.a.is_some()),V::from_bool(n.b.is_some()),V::from_u32(self.prog.counts[i])]);
            for w in [a,b]{for k in 0..8{data.push(V::from_u8((w>>k)&1));}}
        }
        (RowMajorMatrix::new(data,WIDTH),self.prog.output.map(|id|memory[id]))
    }
}
impl BaseAir<V> for ByteAir{
    fn width(&self)->usize{WIDTH}
    fn num_public_values(&self)->usize{32}
    fn num_periodic_columns(&self)->usize{PERIODIC}
    fn periodic_columns(&self)->Cow<'_,[Vec<V>]>{Cow::Borrowed(&self.periodic)}
    // No direct next-row witness access; the lookup permutation argument
    // checks its own running sum transitions in the upstream batch verifier.
    fn main_next_row_columns(&self)->Vec<usize>{Vec::new()}
}
impl<AB> Air<AB> for ByteAir where AB:AirBuilder<F=V>+PermutationAirBuilder+InteractionBuilder {
    fn eval(&self,b:&mut AB){
        let main=b.main();
        let row=main.current_slice();
        let p:Vec<AB::Expr>=b.periodic_values().iter().map(|&v|v.into()).collect();
        for(i,j)in[(ID_A,P_ID_A),(ID_B,P_ID_B),(ID_OUT,P_ID_OUT),(COUNT_A,P_COUNT_A),(COUNT_B,P_COUNT_B),(COUNT_OUT,P_COUNT_OUT)]{
            b.assert_eq(row[i],p[j].clone());
        }
        let a=&row[BITS_A..BITS_A+8];
        let c=&row[BITS_B..BITS_B+8];
        let mut aw=AB::Expr::ZERO;let mut bw=AB::Expr::ZERO;
        let mut xor=AB::Expr::ZERO;let mut andnot=AB::Expr::ZERO;let mut rotate=AB::Expr::ZERO;
        for k in 0..8{
            b.assert_bool(a[k]);b.assert_bool(c[k]);
            let x:AB::Expr=a[k].into();let y:AB::Expr=c[k].into();
            let w=AB::Expr::from_u16(1u16<<k);
            aw+=x.clone()*w.clone();bw+=y.clone()*w.clone();
            xor+=(x.clone()+y.clone()-AB::Expr::TWO*x.clone()*y.clone())*w.clone();
            andnot+=(AB::Expr::ONE-x.clone())*y.clone()*w;
            rotate+=p[P_ROTA+k].clone()*x+p[P_ROTB+k].clone()*y;
        }
        b.assert_eq(row[A],aw.clone());b.assert_eq(row[B],bw.clone());
        b.assert_zero(p[P_FIXED_A].clone()*(aw.clone()-p[P_CONST_A].clone()));
        b.assert_zero((AB::Expr::ONE-p[P_COUNT_B].clone())*(bw.clone()-p[P_CONST_B].clone()));
        b.assert_eq(row[OUT],p[P_COPY].clone()*aw.clone()+p[P_XOR].clone()*xor+p[P_ANDNOT].clone()*andnot+rotate);
        let public:[AB::PublicVar;32]=b.public_values().try_into().unwrap();
        for (i,v) in public.into_iter().enumerate(){
            b.assert_zero(p[P_PUBLIC+i].clone()*(aw.clone()+AB::Expr::from_u16(256)*bw.clone()-Into::<AB::Expr>::into(v)));
        }
        // All multiplicities and IDs have already been constrained to the
        // fixed schedule. The LogUp challenges are sampled after main trace
        // commitment by p3-batch-stark, not selected by the prover.
        b.push_local_interaction(vec![
            (vec![row[ID_A].into(),row[A].into()],Count::bounded(row[COUNT_A].into(),1)),
            (vec![row[ID_B].into(),row[B].into()],Count::bounded(row[COUNT_B].into(),1)),
            (vec![row[ID_OUT].into(),row[OUT].into()],Count::bounded(-AB::Expr::from(row[COUNT_OUT]),MAX_COUNT)),
        ]);
    }
}
type HF=SerializingHasher<Hash512<0>>;
type Compress=CompressionFunctionFromHasher<Hash512<1>,2,8>;
type MMCS=MerkleTreeHidingMmcs<V,u64,HF,Compress,StdRng,2,8,5>;
type Ext=ExtensionMmcs<V,C,MMCS>;
type Pcs=HidingFriPcs<V,Radix2DitParallel<V>,MMCS,Ext,StdRng>;
type Challenger=SerializingChallenger64<V,HashChallenger<u8,Hash512<2>,64>>;
type Config=StarkConfig<Pcs,C,Challenger>;
fn config(seed:[u8;32])->Config{
    let mut root=StdRng::from_seed(seed);
    let mmcs=MMCS::new(HF::new(Hash512::<0>),Compress::new(Hash512::<1>),0,StdRng::from_rng(&mut root));
    let fri=FriParameters{log_blowup:4,log_final_poly_len:2,max_log_arity:3,num_queries:128,
        batch_proof_of_work_bits:0,commit_proof_of_work_bits:0,query_proof_of_work_bits:0,
        mmcs:Ext::new(mmcs.clone())};
    let pcs=Pcs::new(Radix2DitParallel::default(),mmcs,fri,5,StdRng::from_rng(&mut root));
    Config::new(pcs,Challenger::new(HashChallenger::new(vec![],Hash512::<2>)))
}
fn run(seed:[u8;32])->Result<(usize,usize),String>{
    let cfg=config(seed);
    let airs=[ByteAir::new()];
    let (matrix,digest)=airs[0].trace(padded_state(core::array::from_fn(|i|i as u8)));
    if digest!=DIGEST{return Err("independent digest mismatch".into());}
    let pvs=vec![public(DIGEST)];
    let prover=ProverData::<Config>::from_airs_and_degrees(&cfg,&airs,&[DEGREE]).map_err(|e|format!("prover data: {e:?}"))?;
    let traces=[&matrix];
    let instances=StarkInstance::new_multiple(&airs,&traces,&pvs);
    let proof=prove_batch(&cfg,&instances,&prover).map_err(|e|format!("prove: {e:?}"))?;
    let bytes=postcard::to_allocvec(&proof).map_err(|e|format!("encode: {e:?}"))?;
    #[cfg(test)]
    println!("ssa parts commitments={} opened_values={} opening_proof={} lookup_count={}",
        postcard::to_allocvec(&proof.commitments).unwrap().len(),postcard::to_allocvec(&proof.opened_values).unwrap().len(),
        postcard::to_allocvec(&proof.opening_proof).unwrap().len(),prover.common.lookups[0].len());
    #[cfg(test)]
    {
        // Distinguish opened field values from authentication multiproofs.
        let (mask, fri) = &proof.opening_proof;
        let size = |v:&Vec<u8>| v.len(); // measured postcard serialization
        let input_values:usize=fri.input_openings.iter().map(|x|size(&postcard::to_allocvec(&x.opened_values).unwrap())).sum();
        let input_merkle:usize=fri.input_openings.iter().map(|x|size(&postcard::to_allocvec(&x.opening_proof).unwrap())).sum();
        let fold_values:usize=fri.commit_phase_openings.iter().map(|x|size(&postcard::to_allocvec(&x.sibling_values).unwrap())).sum();
        let fold_merkle:usize=fri.commit_phase_openings.iter().map(|x|size(&postcard::to_allocvec(&x.opening_proof).unwrap())).sum();
        println!("SSA opening detail mask={} input_values={} input_merkle={} fold_values={} fold_merkle={} final_poly={} query_batches={} fold_rounds={}",
            postcard::to_allocvec(mask).unwrap().len(),input_values,input_merkle,fold_values,fold_merkle,
            postcard::to_allocvec(&fri.final_poly).unwrap().len(),fri.input_openings.len(),fri.commit_phase_openings.len());
    }
    let mut decoded:BatchProof<Config>=postcard::from_bytes(&bytes).map_err(|e|format!("decode: {e:?}"))?;
    // Both the program/periodic schedule and the degree are fixed by the
    // application verifier. Do not accept a prover-supplied common-data key.
    let verifier_airs=[ByteAir::new()];
    let verifier_data=ProverData::<Config>::from_airs_and_degrees(&cfg,&verifier_airs,&[DEGREE]).map_err(|e|format!("verifier data: {e:?}"))?;
    let accept=|proof:&BatchProof<Config>,d:[u8;64]|proof.degree_bits.as_slice()==[DEGREE]
        && verify_batch(&cfg,&verifier_airs,proof,&[public(d)],&verifier_data.common).is_ok();
    if !accept(&decoded,DIGEST){return Err("valid proof rejected".into());}
    for idx in [0,63]{let mut d=DIGEST;d[idx]^=1;if accept(&decoded,d){return Err("changed digest accepted".into());}}
    // Mutate an opening associated with the lookup permutation.
    decoded.opened_values.instances[0].permutation_local[0]+=C::ONE;
    if accept(&decoded,DIGEST){return Err("changed lookup opening accepted".into());}
    Ok((bytes.len(),bytes.iter().filter(|&&b|b==0).count()))
}
#[unsafe(no_mangle)]
pub extern "C" fn p3_byte_ssa_fixture(a:u32,b:u32,c:u32,d:u32,e:u32,f:u32,g:u32,h:u32)->u64{
    let mut seed=[0u8;32];
    for(i,w)in[a,b,c,d,e,f,g,h].into_iter().enumerate(){seed[i*4..i*4+4].copy_from_slice(&w.to_le_bytes());}
    if let Ok((size,zeros))=run(seed){((size as u64)<<32)|(zeros as u64)}else{0}
}
#[cfg(test)]
mod tests{
    use super::*;
    use p3_field::PrimeField64;
    use tiny_keccak::{Hasher,Sha3};
    #[test]
    fn graph_and_independent_sha3(){
        let air=ByteAir::new();
        let ops=air.prog.nodes.iter().filter(|n|!matches!(n.op,Op::Pad)).count();
        let mass: u64=air.prog.counts.iter().map(|&n|u64::from(n)).sum();
        let max=air.prog.counts.iter().max().copied().unwrap();
        assert_eq!(mass,air.prog.nodes.iter().map(|n|u64::from(n.a.is_some())+u64::from(n.b.is_some())).sum());
        println!("SSA width={WIDTH} rows={ROWS} active={ops} max_count={max} bus_mass={mass} periodic={PERIODIC}");
        for secret in [core::array::from_fn(|i|i as u8),[0;32],[255;32]]{
            let mut h=Sha3::v512();h.update(b"DF-PQ-SHA3-512!!");h.update(&secret);
            let mut expected=[0u8;64];h.finalize(&mut expected);
            let(_,got)=air.trace(padded_state(secret));assert_eq!(got,expected);
        }
    }
    #[test]
    fn malicious_read_detected_by_exact_bus_multiset(){
        // This deterministic diagnostic models the exact lookup relation:
        // change a consumed byte while keeping its write untouched; counts
        // may not cancel. It is NOT a substitute for the cryptographic lookup.
        use std::collections::BTreeMap;
        let air=ByteAir::new();
        let (mut t,_)=air.trace(padded_state([7;32]));
        let check=|trace:&RowMajorMatrix<V>|{
            let mut balances:BTreeMap<(u64,u64),i64>=BTreeMap::new();
            for row in trace.values.chunks_exact(WIDTH){
                for(id,val,count,sign)in[(ID_A,A,COUNT_A,1),(ID_B,B,COUNT_B,1),(ID_OUT,OUT,COUNT_OUT,-1)]{
                    if row[count]!=V::ZERO{
                        *balances.entry((row[id].as_canonical_u64(),row[val].as_canonical_u64())).or_default()+=sign*row[count].as_canonical_u64() as i64;
                    }
                }
            }
            balances.values().all(|&v|v==0)
        };
        assert!(check(&t));
        let i=air.prog.nodes.iter().position(|n|n.a.is_some()).unwrap();
        t.values[i*WIDTH+A]+=V::ONE;
        assert!(!check(&t));
    }
    #[test]
    fn local_constraints_enforce_byte_semantics_and_fixed_schedule(){
        // The ordinary AIR checker checks the base constraints only; the
        // LogUp argument is tested separately with an actual batch proof.
        use p3_air::check_all_constraints;
        let air=ByteAir::new();
        let (t,d)=air.trace(padded_state([7;32]));
        assert!(check_all_constraints(&air,&t,&public(d),Some(1)).is_ok());
        let pos=air.prog.nodes.iter().position(|n|matches!(n.op,Op::Xor)).unwrap();
        let (forged,forged_digest)=air.trace_with_bad_read(padded_state([7;32]),Some(pos));
        assert!(check_all_constraints(&air,&forged,&public(forged_digest),Some(1)).is_ok(),
            "forgery must be locally valid to isolate memory consistency");
        for (lane,bit) in [(0,0),(6,0),(8,63),(9,0),(24,42)]{
            let mut bad=padded_state([7;32]);bad[lane]^=1u64<<bit;
            let (t,d)=air.trace(bad);
            assert!(!check_all_constraints(&air,&t,&public(d),Some(1)).is_ok());
        }
        let (mut bad,d)=air.trace(padded_state([7;32]));
        // Count and address cannot be witness-controlled.
        bad.values[pos*WIDTH+ID_A]+=V::ONE;
        assert!(!check_all_constraints(&air,&bad,&public(d),Some(1)).is_ok());
        let (mut bad,d)=air.trace(padded_state([7;32]));
        bad.values[pos*WIDTH+COUNT_OUT]+=V::ONE;
        assert!(!check_all_constraints(&air,&bad,&public(d),Some(1)).is_ok());
    }
    #[test]
    fn cryptographic_lookup_rejects_locally_consistent_forgery(){
        let cfg=config([74;32]);
        let airs=[ByteAir::new()];
        let pos=airs[0].prog.nodes.iter().position(|n|matches!(n.op,Op::Xor)).unwrap();
        let (matrix,digest)=airs[0].trace_with_bad_read(padded_state([7;32]),Some(pos));
        let (_,correct)=airs[0].trace(padded_state([7;32]));
        assert_ne!(digest,correct);
        let prover=ProverData::<Config>::from_airs_and_degrees(&cfg,&airs,&[DEGREE]).unwrap();
        let traces=[&matrix];
        let pvs=vec![public(digest)];
        let instances=StarkInstance::new_multiple(&airs,&traces,&pvs);
        match prove_batch(&cfg,&instances,&prover){
            Err(e)=>println!("malicious read rejected during proving: {e:?}"),
            Ok(proof)=>{
                assert!(verify_batch(&cfg,&airs,&proof,&pvs,&prover.common).is_err(),"forged lookup accepted");
                println!("malicious read proof rejected by verifier");
            }
        }
    }
    #[test]
    fn prove_byte_ssa(){
        let start=std::time::Instant::now();
        let(bytes,zeros)=run([73;32]).expect("byte SSA proof");
        println!("SSA actual proof bytes={bytes} zeros={zeros} elapsed_ms={}",start.elapsed().as_millis());
    }
}
