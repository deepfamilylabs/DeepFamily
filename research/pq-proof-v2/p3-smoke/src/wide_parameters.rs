//! Comparative parameter screen, *not* an approved production proof system.
//! This reuses the identical fixed SHA3-512 statement and upstream Keccak AIR;
//! only the FRI field, transcript/commitment hash, salt and query count change.
use super::sha3_preimage::{DIGEST, Sha3PreimageAir, padded_state};
#[cfg(test)]
use p3_air::symbolic::AirLayout;
use p3_challenger::{HashChallenger, SerializingChallenger64};
use p3_commit::ExtensionMmcs;
use p3_dft::Radix2DitParallel;
#[cfg(test)]
use p3_field::coset::TwoAdicMultiplicativeCoset;
use p3_field::{PrimeCharacteristicRing, extension::BinomialExtensionField};
use p3_fri::{FriParameters, HidingFriPcs};
use p3_goldilocks::Goldilocks;
use p3_keccak_air::{NUM_KECCAK_COLS, generate_trace_rows};
use p3_merkle_tree::MerkleTreeHidingMmcs;
use p3_symmetric::{CompressionFunctionFromHasher,CryptographicHasher,SerializingHasher};
use p3_uni_stark::{Proof,StarkConfig,prove,verify};
#[cfg(test)]
use p3_uni_stark::{ConjecturedSecurity,OpeningShape,ProvenSecurity,StarkSecurityParams};
use rand::{SeedableRng,rngs::StdRng};
use tiny_keccak::{Hasher,Sha3};

// Three separately tagged SHA3-512 uses. The byte encoding of field words is
// fixed little endian; this is research-only protocol framing, not a reviewed
// application transcript. A 512-bit output is never truncated.
#[derive(Clone,Copy,Debug)]
pub(crate) struct Hash512<const TAG:u8>;
impl<const TAG:u8> CryptographicHasher<u8,[u8;64]> for Hash512<TAG> {
    fn hash_iter<I: IntoIterator<Item=u8>>(&self, input:I)->[u8;64] {
        let mut h=Sha3::v512();
        h.update(b"DF-PQ-WIDE-RESEARCH-V1");
        h.update(&[TAG]);
        let mut buf=[0u8;136];
        let mut len=0;
        for byte in input {
            buf[len]=byte;
            len+=1;
            if len==buf.len() {h.update(&buf);len=0;}
        }
        h.update(&buf[..len]);
        let mut digest=[0u8;64];
        h.finalize(&mut digest);
        digest
    }
}
impl<const TAG:u8> CryptographicHasher<u64,[u64;8]> for Hash512<TAG> {
    fn hash_iter<I: IntoIterator<Item=u64>>(&self,input:I)->[u64;8] {
        let bytes: [u8;64]=self.hash_iter(input.into_iter().flat_map(u64::to_le_bytes));
        core::array::from_fn(|i| u64::from_le_bytes(bytes[8*i..8*i+8].try_into().unwrap()))
    }
}
type V=Goldilocks;
type C=BinomialExtensionField<V,5>;
type HF=SerializingHasher<Hash512<0>>;
type Compress=CompressionFunctionFromHasher<Hash512<1>,2,8>;
// Five Goldilocks salt elements (~320 bits entropy given uniform random
// sampling); hiding PCS also needs a per-instance masking budget below.
type MMCS=MerkleTreeHidingMmcs<V,u64,HF,Compress,StdRng,2,8,5>;
type Ext=ExtensionMmcs<V,C,MMCS>;
type Pcs=HidingFriPcs<V,Radix2DitParallel<V>,MMCS,Ext,StdRng>;
type Challenger=SerializingChallenger64<V,HashChallenger<u8,Hash512<2>,64>>;
type Config=StarkConfig<Pcs,C,Challenger>;
const RANDOM_COLUMNS:usize=5;
#[derive(Debug,Clone,Copy)]
struct Profile {queries:usize,blowup:usize}
impl Profile {
    fn trace_rows(self)->usize {
        // Upstream's hiding budget: 2*(queries + extension_degree*points).
        // At two opening points and degree 5, reserve at least this many rows.
        (2*(self.queries+10)).next_power_of_two().max(64)
    }
    fn degree_bits(self)->usize {self.trace_rows().ilog2() as usize+1}
}
fn parameters(profile:Profile, seed:[u8;32])->(MMCS,FriParameters<Ext>,StdRng) {
    // Derive independent RNG streams via the CSPRNG; the caller MUST supply
    // fresh entropy for non-deterministic benchmarks, though all inputs here
    // are public synthetic fixtures. This is not a production RNG API.
    let mut root=StdRng::from_seed(seed);
    let mmcs=MMCS::new(HF::new(Hash512::<0>),Compress::new(Hash512::<1>),0,StdRng::from_rng(&mut root));
    let fri=FriParameters {
        log_blowup:profile.blowup,log_final_poly_len:2,max_log_arity:1,
        num_queries:profile.queries,batch_proof_of_work_bits:0,
        commit_proof_of_work_bits:0,query_proof_of_work_bits:0,mmcs:Ext::new(mmcs.clone()),
    };
    (mmcs,fri,StdRng::from_rng(&mut root))
}
#[cfg(test)]
fn report(profile:Profile, fri:&FriParameters<Ext>)->(usize,usize,usize,usize) {
    let air=Sha3PreimageAir;
    // floor(log2(p^5)) = 319; classical collision term assumes ideal 512-bit
    // SHA3. These are inputs to upstream's RBR / classical-style accounting,
    // NOT post-quantum security bits or an implementation audit.
    let params=StarkSecurityParams::from_air::<V,C,_>(
        fri.security_regime(),&air,AirLayout::from_air::<V>(&air),
        TwoAdicMultiplicativeCoset::new(V::ONE,profile.trace_rows().ilog2() as usize).unwrap(),
        319,256,2,OpeningShape::hiding(RANDOM_COLUMNS),fri.grinding_sites());
    let proven=ProvenSecurity::compute_from_proof(profile.degree_bits(),&params);
    let conjectured=ConjecturedSecurity::compute_from_params(&params,profile.degree_bits());
    (proven.unique_decoding_bits,proven.list_decoding_bits,
     conjectured.security_bits,params.num_batched_functions)
}
fn public()->[V;32] {core::array::from_fn(|i| V::from_u16(u16::from_le_bytes([DIGEST[2*i],DIGEST[2*i+1]])))}
fn run(profile:Profile,seed:[u8;32])->Result<(usize,usize),String> {
    run_with_arity(profile, seed, 1)
}
fn run_with_arity(profile:Profile,seed:[u8;32],arity:usize)->Result<(usize,usize),String> {
    let (mmcs,mut fri,rng)=parameters(profile,seed);
    fri.max_log_arity=arity;
    let pcs=Pcs::new(Radix2DitParallel::default(),mmcs,fri,RANDOM_COLUMNS,rng);
    let config=Config::new(pcs,Challenger::new(HashChallenger::new(vec![],Hash512::<2>)));
    let state=padded_state(core::array::from_fn(|i|i as u8));
    let rows=profile.trace_rows();
    // Repeat the *same* synthetic mapping as a mask-height experiment. Every
    // complete permutation is constrained by Sha3PreimageAir. The application
    // verifier binds the exact size; no truncated trace can skip the rounds.
    let trace=generate_trace_rows::<V>(vec![state;rows/24],0);
    if trace.values.len()!=rows*NUM_KECCAK_COLS {return Err("trace size".into());}
    let p=public();
    let proof=prove(&config,&Sha3PreimageAir,trace,&p).map_err(|e|format!("prove: {e:?}"))?;
    let accepted=|proof:&Proof<Config>,public:&[V;32]|proof.degree_bits==profile.degree_bits()&&
        verify(&config,&Sha3PreimageAir,proof,public).is_ok();
    let bytes=postcard::to_allocvec(&proof).map_err(|e|format!("serialization: {e:?}"))?;
    #[cfg(test)]
    {
        println!("parts queries={} commitments={} opened_values={} opening_proof={}",profile.queries,
            postcard::to_allocvec(&proof.commitments).unwrap().len(),
            postcard::to_allocvec(&proof.opened_values).unwrap().len(),
            postcard::to_allocvec(&proof.opening_proof).unwrap().len());
        if let Some(dir)=std::env::var_os("DF_PQ_EXPORT_FIXTURES_DIR"){
            let name=if arity==1{format!("wide-{}.postcard",profile.queries)}else{format!("wide-{}-arity{}.postcard",profile.queries,arity)};
            let path=std::path::PathBuf::from(dir).join(name);
            std::fs::write(path,&bytes).map_err(|e|format!("fixture write: {e:?}"))?;
        }
    }
    let decoded:Proof<Config>=postcard::from_bytes(&bytes).map_err(|e|format!("decode: {e:?}"))?;
    if !accepted(&decoded,&p) {return Err("valid proof rejected".into());}
    for change in [0,31] {
        let mut bad=p;bad[change]+=V::ONE;
        if accepted(&decoded,&bad) {return Err("mutated digest accepted".into());}
    }
    let mut short=decoded;short.degree_bits-=1;
    if accepted(&short,&p) {return Err("short degree accepted".into());}
    let zeros=bytes.iter().filter(|&&b|b==0).count();
    Ok((bytes.len(),zeros))
}
// Public synthetic fixture only. Browser supplies 256 bits of fresh entropy
// using Web Crypto, not from a wallet/user witness. 0 return signals failure.
// High 32 bits = postcard byte count; low 32 bits = count of zero bytes.
#[unsafe(no_mangle)]
pub extern "C" fn p3_wide_fixture(profile:u32,a:u32,b:u32,c:u32,d:u32,e:u32,f:u32,g:u32,h:u32)->u64 {
    let p=match profile {
        0=>Profile{queries:64,blowup:3},
        1=>Profile{queries:128,blowup:4},
        _=>return 0,
    };
    let words=[a,b,c,d,e,f,g,h];
    let mut seed=[0u8;32];
    for (i,w) in words.into_iter().enumerate(){seed[i*4..i*4+4].copy_from_slice(&w.to_le_bytes());}
    if let Ok((size,zeros))=run(p,seed) {((size as u64)<<32)|(zeros as u64)}else{0}
}
// Same wide synthetic statement, query count and LDE as profile 1, varying
// the maximum FRI log-fold arity only. Research benchmark, not secure.
#[unsafe(no_mangle)]
pub extern "C" fn p3_fri_fold_fixture(arity:u32,a:u32,b:u32,c:u32,d:u32,e:u32,f:u32,g:u32,h:u32)->u64 {
    if !(2..=4).contains(&arity){return 0;}
    let words=[a,b,c,d,e,f,g,h];
    let mut seed=[0u8;32];
    for (i,w) in words.into_iter().enumerate(){seed[i*4..i*4+4].copy_from_slice(&w.to_le_bytes());}
    if let Ok((size,zeros))=run_with_arity(Profile{queries:128,blowup:4},seed,arity as usize) {((size as u64)<<32)|(zeros as u64)}else{0}
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn parameter_screen() {
        // Symbolic AIR / actual mask layout; no large proofs are generated
        // here. Report these as upstream estimates only, never QROM bounds.
        for blowup in [3,4,5] {
            for queries in [16,64,128,256,512] {
                let p=Profile{queries,blowup};
                let (_,fri,_)=parameters(p,[0;32]);
                let (udr,ldr,conj,batched)=report(p,&fri);
                println!("screen blowup={} queries={} rows={} UDR={} LDR={} conjectured={} batched={}",blowup,queries,p.trace_rows(),udr,ldr,conj,batched);
            }
        }
    }
    #[test]
    fn compare_actual_wide_proofs() {
        for (i,p) in [Profile{queries:64,blowup:3},Profile{queries:128,blowup:4}].into_iter().enumerate() {
            let now=std::time::Instant::now();
            let (bytes,zeros)=run(p,[i as u8+1;32]).expect("wide profile");
            println!("proof {} bytes={} zeros={} nonzeros={} ms={} rows={}",i,bytes,zeros,bytes-zeros,now.elapsed().as_millis(),p.trace_rows());
        }
    }
    #[test]
    fn compact_fri_same_statement() {
        let p=Profile{queries:128,blowup:4};
        for arity in [2,3,4] {
            let (_,mut fri,_)=parameters(p,[1;32]);
            fri.max_log_arity=arity;
            let (udr,ldr,conj,_)=report(p,&fri);
            let now=std::time::Instant::now();
            let (bytes,zeros)=run_with_arity(p,[2;32],arity).expect("compact FRI");
            println!("compact arity={} bytes={} zeros={} ms={} UDR={} LDR={} conjectured={}",arity,bytes,zeros,now.elapsed().as_millis(),udr,ldr,conj);
        }
    }
    #[test]
    fn tagged_sha3_vectors() {
        let actual:[u8;64]=Hash512::<0>.hash_iter(b"abc".iter().copied());
        let hex=actual.iter().map(|b|format!("{b:02x}")).collect::<String>();
        assert_eq!(hex,"803407f592b1271b621c4e9a9fb949ebc80f1a4d8180fa019b1b29d79bb4c4b87ae8b84422586690e74ba3ef9d407a0eda59207622d5c9a74765b878c5524b6f");
        assert_ne!(actual,Hash512::<1>.hash_iter(b"abc".iter().copied()));
        assert_ne!(actual,Hash512::<0>.hash_iter(b"abc\0".iter().copied()));
    }
}
