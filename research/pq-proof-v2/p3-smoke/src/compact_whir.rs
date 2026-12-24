//! Hiding WHIR polynomial-opening experiment. NOT a full proof of SHA3-512,
//! PersonRelation, or a production-QROM-secure configuration. It measures a
//! possible building block independently, using the same wide field and
//! standard hash family as wide_parameters.rs.
use super::wide_parameters::Hash512;
use p3_challenger::{HashChallenger,SerializingChallenger64};
use p3_commit::MultilinearPcs;
use p3_dft::Radix2DFTSmallBatch;
use p3_field::PrimeCharacteristicRing;
use p3_field::extension::BinomialExtensionField;
use p3_goldilocks::Goldilocks;
use p3_merkle_tree::MerkleTreeMmcs;
use p3_multilinear_util::{point::Point,poly::Poly};
use p3_symmetric::{CompressionFunctionFromHasher,SerializingHasher};
use p3_whir::parameters::{FoldingFactor,ProtocolParameters,SecurityAssumption};
use p3_whir::{HidingWhirPcs,ZkParameters,ZkWhirConfig};
use rand::{SeedableRng,rngs::StdRng};
type F=Goldilocks;
type EF=BinomialExtensionField<F,5>;
type Ch=SerializingChallenger64<F,HashChallenger<u8,Hash512<5>,64>>;
type Tree=MerkleTreeMmcs<F,u64,SerializingHasher<Hash512<3>>,CompressionFunctionFromHasher<Hash512<4>,2,8>,2,8>;
type Pcs=HidingWhirPcs<EF,F,Radix2DFTSmallBatch<F>,Tree,Ch,StdRng>;
type Commitment=<Pcs as MultilinearPcs<EF,Ch>>::Commitment;
type Proof=<Pcs as MultilinearPcs<EF,Ch>>::Proof;
fn challenger()->Ch {Ch::new(HashChallenger::new(vec![],Hash512::<5>))}
fn run(num_vars:usize,security_level:usize,seed:[u8;32],rate:usize,mask_rate:usize)->Result<(usize,usize),String>{
    // Johnson bound and no grinding. Per-error-term target, NOT QROM or
    // combined STARK security. The library derives and enforces mask budgets;
    // if it refuses, we do not weaken the target or bypass its guards.
    let config=ZkWhirConfig::new(num_vars,ProtocolParameters{
        security_level,pow_bits:0,round_log_inv_rates:vec![],
        folding_factor:FoldingFactor::Constant(4),
        soundness_type:SecurityAssumption::JohnsonBound,
        starting_log_inv_rate:rate,
    },ZkParameters{ell_zk:3,mask_log_inv_rate:mask_rate}).map_err(|e|format!("config: {e:?}"))?;
    #[cfg(test)]
    {
        let r=config.hiding_base_case_security_report();
        println!("WHIR mask report target={security_level} vars={num_vars} rate={rate} mask_rate={mask_rate} RBR={:?} gamma={:?} query={:?}",
            r.round_by_round,r.gamma_round.combined,r.query_round.before_pow);
    }
    let tree=Tree::new(SerializingHasher::new(Hash512::<3>),CompressionFunctionFromHasher::new(Hash512::<4>),0);
    let pcs=Pcs::new(config,Radix2DFTSmallBatch::default(),tree,StdRng::from_seed(seed));
    let mut fixture_rng=StdRng::seed_from_u64(41);
    let witness=Poly::<F>::rand(&mut fixture_rng,num_vars);
    let point=Point::<EF>::rand(&mut fixture_rng,num_vars);
    let expected=witness.eval_base(&point);
    let mut ch=challenger();
    let (commitment,prover_data)=pcs.commit(witness,&mut ch).map_err(|e|format!("commit: {e:?}"))?;
    let proof=pcs.open(prover_data,vec![point.clone()],&mut ch).map_err(|e|format!("open: {e:?}"))?;
    if proof.evals.as_slice()!=[expected] {return Err("incorrect evaluation".into());}
    // Account for commitment and proof, not just the opening messages.
    let encoded=postcard::to_allocvec(&(commitment,proof)).map_err(|e|format!("encode: {e:?}"))?;
    let (commitment,mut proof):(Commitment,Proof)=postcard::from_bytes(&encoded).map_err(|e|format!("decode: {e:?}"))?;
    pcs.verify(&commitment,&proof,&mut challenger(),vec![point.clone()]).map_err(|e|format!("verify: {e:?}"))?;
    // A fixed externally supplied evaluation is part of an application statement;
    // do not accept merely because the prover provided a valid evaluation.
    if proof.evals.as_slice()!=[expected] {return Err("decoded public evaluation".into());}
    proof.evals[0]+=EF::ONE;
    if pcs.verify(&commitment,&proof,&mut challenger(),vec![point]).is_ok() {return Err("changed evaluation accepted".into());}
    Ok((encoded.len(),encoded.iter().filter(|&&x|x==0).count()))
}
// Synthetic polynomial fixture. WebCrypto seed for randomness; only public
// generated data are used. 0 means configuration or proof rejected.
#[unsafe(no_mangle)]
pub extern "C" fn p3_whir_opening_fixture(profile:u32,a:u32,b:u32,c:u32,d:u32,e:u32,f:u32,g:u32,h:u32)->u64 {
    let (target,rate,mask_rate)=match profile{0=>(128,3,3),1=>(192,3,3),2=>(256,3,3),3=>(128,5,6),4=>(256,5,6),_=>return 0};
    let mut seed=[0u8;32];
    for (i,w) in [a,b,c,d,e,f,g,h].into_iter().enumerate(){seed[i*4..i*4+4].copy_from_slice(&w.to_le_bytes());}
    if let Ok((bytes,zeros))=run(16,target,seed,rate,mask_rate){((bytes as u64)<<32)|(zeros as u64)}else{0}
}
#[cfg(test)]
mod tests{
    use super::*;
    #[test]
    fn compare_whir_opening_targets(){
        for (target,rate,mask_rate) in [(128,3,3),(192,3,3),(256,3,3),(128,5,6),(256,5,6)]{
            let t=std::time::Instant::now();
            let (bytes,zeros)=run(16,target,[41;32],rate,mask_rate).expect("WHIR profile fixture");
            println!("WHIR target={target} vars=16 rate={rate} mask_rate={mask_rate} bytes={bytes} zeros={zeros} ms={}",t.elapsed().as_millis());
        }
    }
}
