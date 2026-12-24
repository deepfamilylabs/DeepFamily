//! Synthetic proof-system smoke test. NOT a PersonRelation proof, and the
//! upstream testing FRI settings and deterministic RNG are NOT secure parameters.
//! It only demonstrates that the pinned hiding PCS proof path can execute in
//! a local Rust/WASM environment, without a proving server.
use p3_air::{Air, AirBuilder, BaseAir, WindowAccess};
use p3_baby_bear::BabyBear;
use p3_challenger::{HashChallenger, SerializingChallenger32};
use p3_commit::ExtensionMmcs;
use p3_dft::Radix2DitParallel;
use p3_field::PrimeCharacteristicRing;
use p3_field::extension::BinomialExtensionField;
use p3_fri::{FriParameters, HidingFriPcs};
use p3_keccak::{Keccak256Hash, KeccakF};
use p3_matrix::dense::RowMajorMatrix;
use p3_merkle_tree::MerkleTreeHidingMmcs;
use p3_symmetric::{CompressionFunctionFromHasher, PaddingFreeSponge, SerializingHasher};
use p3_uni_stark::{StarkConfig, prove, verify};
use rand::{SeedableRng, rngs::StdRng};

struct SmokeAir;
impl<F> BaseAir<F> for SmokeAir {
    fn width(&self) -> usize { 2 }
    fn num_public_values(&self) -> usize { 3 }
    fn max_constraint_degree(&self) -> Option<usize> { Some(2) }
}
impl<AB:AirBuilder> Air<AB> for SmokeAir {
    fn eval(&self,b:&mut AB) {
        let main=b.main();
        let local=main.current_slice();
        let next=main.next_slice();
        let p=b.public_values();
        let (a,z,end)=(p[0],p[1],p[2]);
        b.when_first_row().assert_eq(local[0],a);
        b.when_first_row().assert_eq(local[1],z);
        b.when_transition().assert_eq(local[1],next[0]);
        b.when_transition().assert_eq(local[0]+local[1],next[1]);
        b.when_last_row().assert_eq(local[1],end);
    }
}

type V=BabyBear;
type C=BinomialExtensionField<V,4>;
type Hash=PaddingFreeSponge<KeccakF,25,17,4>;
type FHash=SerializingHasher<Hash>;
type Compress=CompressionFunctionFromHasher<Hash,2,4>;
type MMCS=MerkleTreeHidingMmcs<
    [V;p3_keccak::VECTOR_LEN], [u64;p3_keccak::VECTOR_LEN],
    FHash, Compress, StdRng, 2,4,4>;
type ExtMMCS=ExtensionMmcs<V,C,MMCS>;
type Dft=Radix2DitParallel<V>;
type Pcs=HidingFriPcs<V,Dft,MMCS,ExtMMCS,StdRng>;
type Challenger=SerializingChallenger32<V,HashChallenger<u8,Keccak256Hash,32>>;
type Config=StarkConfig<Pcs,C,Challenger>;

fn smoke() -> bool {
    let hash=Hash::new(KeccakF {});
    let mmcs=MMCS::new(FHash::new(hash),Compress::new(hash),0,StdRng::seed_from_u64(1));
    let fri=FriParameters::new_testing(ExtMMCS::new(mmcs.clone()),2);
    let pcs=Pcs::new(Dft::default(),mmcs,fri,4,StdRng::seed_from_u64(2));
    let config=Config::new(pcs,Challenger::from_hasher(vec![],Keccak256Hash {}));
    let mut rows=Vec::with_capacity(64);
    let (mut a,mut b)=(V::ZERO,V::ONE);
    for _ in 0..32 { rows.extend([a,b]); (a,b)=(b,a+b); }
    let end=rows[63];
    let p=[V::ZERO,V::ONE,end];
    let Ok(proof)=prove(&config,&SmokeAir,RowMajorMatrix::new(rows,2),&p) else {return false};
    verify(&config,&SmokeAir,&proof,&p).is_ok() &&
        verify(&config,&SmokeAir,&proof,&[p[0],p[1],p[2]+V::ONE]).is_err()
}

#[unsafe(no_mangle)]
pub extern "C" fn p3_synthetic_prove_and_verify() -> u32 {u32::from(smoke())}

#[cfg(test)]
mod tests { #[test] fn valid_and_changed_public_value() {assert!(super::smoke());} }

mod sha3_preimage;
pub use sha3_preimage::p3_sha3_512_fixture;

mod wide_parameters;
pub use wide_parameters::{p3_wide_fixture,p3_fri_fold_fixture};

mod compact_whir;
pub use compact_whir::p3_whir_opening_fixture;

mod narrow_keccak;
pub use narrow_keccak::p3_narrow_fixture;

mod byte_ssa;
pub use byte_ssa::p3_byte_ssa_fixture;
