//! Single-block SHA3-512 preimage feasibility test, NOT an audited ZK protocol.
//! The fixed public synthetic fixture and deterministic proof randomness are
//! deliberate: never use this entry point or parameter set for real secrets.
use super::*;
use core::borrow::Borrow;
use p3_keccak_air::{KeccakAir, KeccakCols, NUM_KECCAK_COLS, generate_trace_rows};
use p3_uni_stark::Proof;

// Exact fixed-width statement:
// SHA3-512("DF-PQ-SHA3-512!!" || private_bytes[32]) == public_digest[64].
// FIPS 202 rate = 72 bytes, capacity = 128 bytes;
// the 48-byte message leaves one byte for 0x06 and byte 71 for 0x80.
const DOMAIN: &[u8; 16] = b"DF-PQ-SHA3-512!!";
pub(crate) const DIGEST: [u8; 64] = [
    0xc8,0x64,0xdb,0xad,0x5f,0x2d,0x7d,0x0c,0x93,0x77,0xba,0xb3,0xb1,0x91,0xc4,0xf4,
    0x4a,0x29,0xc3,0x50,0xbf,0xbe,0x08,0x38,0xc1,0xd0,0x29,0xbd,0x29,0x0a,0xb5,0xd7,
    0xf8,0x6c,0x8c,0x59,0x7e,0x6c,0x88,0xc6,0x5b,0x21,0x5a,0x36,0xe4,0x9d,0xf8,0xf3,
    0xd5,0x09,0x59,0x68,0xa6,0x21,0x70,0xac,0x6d,0xad,0x5b,0x9f,0xe5,0x09,0xf8,0xb2,
];
const TRACE_ROWS: usize = 64;
// Hiding PCS extends the degree by one bit: 64 rows => degree_bits=7.
// A shorter trace must not be accepted: it could omit the final Keccak round.
const PROOF_DEGREE_BITS: usize = 7;
pub(crate) struct Sha3PreimageAir;
impl<F> BaseAir<F> for Sha3PreimageAir {
    fn width(&self) -> usize { NUM_KECCAK_COLS }
    fn num_public_values(&self) -> usize { 32 }
}
impl<AB: AirBuilder> Air<AB> for Sha3PreimageAir {
    fn eval(&self, b: &mut AB) {
        // The upstream AIR checks all round transitions and decomposes each
        // input limb into 16 Boolean bits. It is a permutation, not a hash:
        // the wrapper must constrain padding, capacity and the output below.
        KeccakAir {}.eval(b);
        let main=b.main();
        let row: &KeccakCols<AB::Var> = main.current_slice().borrow();
        for i in 0..100 {
            let word=i/4;
            let v=row.preimage[word/5][word%5][i%4];
            // The 16 secret limbs (bytes 16..48) are private and range-checked
            // by the upstream AIR. Every other input limb is fixed.
            let fixed = match i {
                0..=7 => u16::from_le_bytes([DOMAIN[2*i], DOMAIN[2*i+1]]),
                8..=23 => continue,
                24 => 0x0006,
                35 => 0x8000,
                _ => 0,
            };
            b.when(row.step_flags[23]).assert_eq(v, AB::Expr::from_u16(fixed));
        }
        // Fixed 64-row trace has two complete permutations (rows 23 and 47).
        // Both are bound to the same digest and canonical input format.
        // Padding rows 48..63 cannot complete another permutation.
        // 32 ordered u16 limbs bind all 512 bits, no field reduction.
        let public: [AB::PublicVar;32] = b.public_values().try_into().unwrap();
        for (i, p) in public.into_iter().enumerate() {
            let word=i/4;
            b.when(row.step_flags[23]).assert_eq(row.a_prime_prime_prime(word/5,word%5,i%4), p);
        }
    }
}
pub(crate) fn padded_state(secret: [u8;32]) -> [u64;25] {
    let mut input=[0u8;200];
    input[..16].copy_from_slice(DOMAIN);
    input[16..48].copy_from_slice(&secret);
    input[48]=0x06;
    input[71]=0x80;
    core::array::from_fn(|i| u64::from_le_bytes(input[i*8..i*8+8].try_into().unwrap()))
}
fn public_digest(digest: [u8;64]) -> [V;32] {
    core::array::from_fn(|i| V::from_u16(u16::from_le_bytes([digest[2*i],digest[2*i+1]])))
}
fn test_config() -> Config {
    // NOT production/security-selected parameters. 256-bit commitment hash,
    // 4 x BabyBear challenge field, and finite queries are independent bounds;
    // a 512-bit application digest does not upgrade any of these.
    let hash=Hash::new(KeccakF {});
    let mmcs=MMCS::new(FHash::new(hash),Compress::new(hash),0,StdRng::seed_from_u64(31));
    let mut fri=FriParameters::new_testing(ExtMMCS::new(mmcs.clone()),2);
    fri.log_blowup=3;
    fri.num_queries=16;
    fri.commit_proof_of_work_bits=0;
    fri.query_proof_of_work_bits=0;
    let pcs=Pcs::new(Dft::default(),mmcs,fri,4,StdRng::seed_from_u64(32));
    Config::new(pcs,Challenger::from_hasher(vec![],Keccak256Hash {}))
}
fn verify_fixture(config: &Config, proof: &Proof<Config>, public: &[V;32]) -> bool {
    proof.degree_bits == PROOF_DEGREE_BITS && verify(config,&Sha3PreimageAir,proof,public).is_ok()
}
fn fixture() -> Result<usize,String> {
    let config=test_config();
    let secret=core::array::from_fn(|i| i as u8);
    let state=padded_state(secret);
    // Repeat the fixture to satisfy the PCS hiding budget at 16 queries.
    let trace=generate_trace_rows::<V>(vec![state,state],0);
    if trace.values.len() != TRACE_ROWS*NUM_KECCAK_COLS {return Err("trace length".into())}
    let p=public_digest(DIGEST);
    let proof=prove(&config,&Sha3PreimageAir,trace,&p).map_err(|e|format!("prove: {e:?}"))?;
    if !verify_fixture(&config,&proof,&p) {return Err(format!("verify: degree_bits={}, error={:?}",proof.degree_bits,verify(&config,&Sha3PreimageAir,&proof,&p)))}
    // Verify the exact serialized proof, not a separate witness calculation.
    let bytes=postcard::to_allocvec(&proof).map_err(|e|format!("serialize: {e:?}"))?;
    let decoded:Proof<Config>=postcard::from_bytes(&bytes).map_err(|e|format!("deserialize: {e:?}"))?;
    if !verify_fixture(&config,&decoded,&p) {return Err("decoded proof".into())}
    for i in 0..32 {
        let mut changed=p;
        changed[i]+=V::ONE;
        if verify_fixture(&config,&decoded,&changed) {return Err(format!("accepted changed digest limb {i}"))}
    }
    let mut wrong_height=decoded;
    wrong_height.degree_bits-=1;
    if verify_fixture(&config,&wrong_height,&p) {return Err("accepted wrong degree".into())}
    Ok(bytes.len())
}
/// Return serialized proof bytes on success, zero on failure. Synthetic only.
#[unsafe(no_mangle)]
pub extern "C" fn p3_sha3_512_fixture() -> u32 {fixture().unwrap_or(0) as u32}

#[cfg(test)]
mod tests {
    use super::*;
    use p3_air::check_all_constraints;
    #[test]
    fn proof_and_all_digest_limbs() {
        let bytes=fixture().expect("full proof and rejection checks");
        println!("SHA3-512 synthetic proof postcard bytes: {bytes}");
    }
    #[test]
    fn second_independent_digest_and_preimage() {
        let digest = [
            0xbc,0xe7,0xb9,0xfa,0x71,0x5e,0xb1,0x15,0x7d,0x94,0xeb,0x4b,0x22,0x12,0xcc,0x3a,
            0x02,0x46,0x5d,0x64,0x20,0xb2,0xe2,0xff,0x55,0xce,0x5b,0xc9,0x00,0xed,0xc0,0x1b,
            0x1a,0x23,0x3a,0x79,0x78,0x46,0x02,0xf3,0xfa,0xf0,0x81,0x57,0xdf,0x8b,0x91,0xb9,
            0x0b,0x9d,0xa7,0x6f,0xd4,0xad,0xee,0x4d,0x84,0x36,0x5f,0xf7,0xfd,0xfe,0x69,0xc9,
        ];
        let config=test_config();
        let state=padded_state([255;32]);
        let trace=generate_trace_rows::<V>(vec![state,state],0);
        let public=public_digest(digest);
        let proof=prove(&config,&Sha3PreimageAir,trace,&public).expect("second fixture");
        assert!(verify_fixture(&config,&proof,&public));
        assert!(!verify_fixture(&config,&proof,&public_digest(DIGEST)));
    }
    #[test]
    fn malformed_state_rejected_by_air() {
        let state=padded_state(core::array::from_fn(|i| i as u8));
        let public=public_digest(DIGEST);
        let trace=generate_trace_rows::<V>(vec![state,state],0);
        assert!(check_all_constraints(&Sha3PreimageAir,&trace,&public,Some(1)).is_ok());
        use p3_symmetric::Permutation;
        // For each malformed state, supply its *own correct permutation
        // output* as the public digest. This isolates padding/domain/capacity
        // constraints, rather than merely rejecting a changed digest.
        for (word, bit) in [(0,0),(6,0),(7,0),(8,63),(9,0),(24,63)] {
            let mut bad=state;
            bad[word]^=1<<bit;
            let mut result=bad;
            KeccakF {}.permute_mut(&mut result);
            let digest=core::array::from_fn(|i| result[i/8].to_le_bytes()[i%8]);
            let trace=generate_trace_rows::<V>(vec![bad,bad],0);
            assert!(!check_all_constraints(&Sha3PreimageAir,&trace,&public_digest(digest),Some(1)).is_ok(),
                    "bad word {word}, bit {bit}");
        }
        let mut changed_secret=state;
        changed_secret[2]^=1;
        let trace=generate_trace_rows::<V>(vec![changed_secret,changed_secret],0);
        assert!(!check_all_constraints(&Sha3PreimageAir,&trace,&public,Some(1)).is_ok());
    }
    #[test]
    fn genuinely_short_trace_cannot_bypass_digest_binding() {
        let config=test_config();
        let mut trace=generate_trace_rows::<V>(vec![padded_state([42;32])],0);
        trace.values.truncate(8*NUM_KECCAK_COLS);
        let arbitrary=[V::ZERO;32];
        // At 8 rows round 23 never executes. The hiding PCS must not
        // permit such undersized masks; application verification separately
        // checks exact proof degree, as exercised in fixture().
        assert!(prove(&config,&Sha3PreimageAir,trace,&arbitrary).is_err());
    }
}
