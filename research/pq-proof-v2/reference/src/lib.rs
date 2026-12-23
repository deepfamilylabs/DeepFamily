//! Research-only reference predicates for a candidate complete SHA-512
//! identity commitment. This code receives the private witness directly.
//! It is NOT a STARK, verifier, production protocol, or a privacy proof.
use sha2::{Digest, Sha512};

pub type Digest512 = [u8; 64];

#[derive(Clone, PartialEq, Eq)]
pub struct Identity {
    pub name_digest: Digest512,
    pub secret: [u8; 32],
    pub year: u16,
    pub month: u8,
    pub day: u8,
    pub gender: u8,
    pub bc: bool,
    pub suite: u32,
}

impl Identity {
    pub const EMPTY: Self = Self {
        name_digest: [0; 64], secret: [0; 32], year: 0, month: 0,
        day: 0, gender: 0, bc: false, suite: 0,
    };
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Error { EmptySecret, ZeroSuite, InvalidDate, NoncanonicalAbsent, ZeroCommitment }

fn valid_date(year: u16, month: u8, day: u8, bc: bool) -> bool {
    if month > 12 { return false; }
    // Match current Circom's PartialDate: zero year means unknown and
    // admits February 29. BCE magnitude is year - 1 when known.
    let magnitude = u32::from(year) - u32::from(bc && year != 0);
    let leap = magnitude % 4 == 0 && (magnitude % 100 != 0 || magnitude % 400 == 0);
    let limit = match month { 2 => if leap {29} else {28},
        4 | 6 | 9 | 11 => 30, _ => 31 };
    day <= limit
}

fn role_commitment(present: bool, role: &Identity) -> Result<Digest512, Error> {
    if !present {
        return if *role == Identity::EMPTY { Ok([0;64]) } else { Err(Error::NoncanonicalAbsent) };
    }
    if role.secret == [0;32] { return Err(Error::EmptySecret); }
    if role.suite == 0 { return Err(Error::ZeroSuite); }
    if !valid_date(role.year, role.month, role.day, role.bc) { return Err(Error::InvalidDate); }
    // Deliberately experimental transcript with fixed-width inputs.
    // Caller supplies a private prepared name digest and derived high-entropy
    // secret; no claim about production identity KDF or proof of real kinship.
    let mut h = Sha512::new();
    h.update(b"DeepFamily:research-only:IdentityCommitment:SHA-512:v1");
    h.update(role.suite.to_be_bytes());
    h.update(role.name_digest);
    h.update(role.secret);
    h.update(role.year.to_be_bytes());
    h.update([role.month, role.day, role.gender, u8::from(role.bc)]);
    let out: Digest512 = h.finalize().into();
    if out == [0;64] { return Err(Error::ZeroCommitment); }
    Ok(out)
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PublicRelation {
    pub person: Digest512,
    pub father: Digest512,
    pub mother: Digest512,
    pub submitter: [u8;20],
    pub self_suite: u32,
}

// This callable receives the complete witness; actual prover constraints must
// enforce the same relation without revealing the witness to any verifier.
pub fn reference_relation(person: &Identity, has_father: bool, father: &Identity,
    has_mother: bool, mother: &Identity, submitter: [u8;20]) -> Result<PublicRelation, Error> {
    Ok(PublicRelation {
        person: role_commitment(true, person)?,
        father: role_commitment(has_father, father)?,
        mother: role_commitment(has_mother, mother)?,
        submitter, self_suite: person.suite,
    })
}

// 512-bit digest stays complete at the public-input boundary.
pub fn limbs(digest: Digest512) -> [u128;4] {
    std::array::from_fn(|i| u128::from_be_bytes(digest[i*16..(i+1)*16].try_into().unwrap()))
}
pub fn from_limbs(parts: [u128;4]) -> Digest512 {
    let mut digest=[0;64];
    for (chunk, v) in digest.chunks_exact_mut(16).zip(parts) { chunk.copy_from_slice(&v.to_be_bytes()); }
    digest
}

fn synthetic(year: u16, month:u8, day:u8, marker:u8) -> Identity {
    Identity { name_digest: [marker;64], secret:[marker;32], year, month,day, gender:1,bc:false,suite:1 }
}
fn fixture_ok() -> bool {
    let me=synthetic(2000,2,29,11);
    let father=synthetic(1970,1,2,12);
    let empty=Identity::EMPTY;
    let v=reference_relation(&me,true,&father,false,&empty,[8;20]).unwrap();
    let bad=synthetic(1900,2,29,11);
    const EXPECTED_PERSON: [u8;64] = [
        // Filled from an independent Python hashlib reference vector.
        131, 63, 61, 26, 143, 135, 68, 112, 224, 17, 92, 98, 91, 91, 233, 75, 219, 121, 14, 4, 142, 16, 114, 33, 15, 85, 185, 72, 114, 81, 68, 143, 5, 37, 73, 228, 51, 66, 55, 46, 150, 168, 122, 194, 20, 73, 84, 32, 166, 140, 32, 131, 73, 10, 69, 89, 143, 208, 237, 39, 114, 97, 252, 233
    ];
    v.person==EXPECTED_PERSON && v.father!=v.person && v.mother==[0;64] &&
        from_limbs(limbs(v.person))==v.person &&
        reference_relation(&bad,true,&father,false,&empty,[8;20])==Err(Error::InvalidDate) &&
        reference_relation(&me,false,&father,false,&empty,[8;20])==Err(Error::NoncanonicalAbsent)
}

// Browser smoke entrypoint only. There are no inputs or real private data.
#[unsafe(no_mangle)]
pub extern "C" fn research_self_test() -> u32 { u32::from(fixture_ok()) }

#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn fixed_independent_vector() { assert!(fixture_ok()); }
    #[test] fn date_boundaries() {
        assert!(valid_date(0,2,29,false)); assert!(valid_date(1,2,29,true));
        assert!(!valid_date(2,2,29,true)); assert!(!valid_date(1900,2,29,false));
        assert!(valid_date(2000,2,29,false)); assert!(!valid_date(2000,2,30,false));
        assert!(!valid_date(1,13,0,false)); assert!(!valid_date(2025,4,31,false));
        assert!(valid_date(2025,0,0,false));
    }
    #[test] fn presence_secret_suite_and_public_binding() {
        let me=synthetic(2000,2,29,11); let e=Identity::EMPTY;
        let v=reference_relation(&me,false,&e,false,&e,[8;20]).unwrap();
        let mut bad=me.clone(); bad.secret=[0;32];
        assert_eq!(reference_relation(&bad,false,&e,false,&e,[8;20]),Err(Error::EmptySecret));
        bad=me.clone();bad.suite=0;
        assert_eq!(reference_relation(&bad,false,&e,false,&e,[8;20]),Err(Error::ZeroSuite));
        assert_ne!(reference_relation(&me,false,&e,false,&e,[9;20]).unwrap(),v);
        bad=me.clone();bad.suite=2;
        assert_ne!(reference_relation(&bad,false,&e,false,&e,[8;20]).unwrap(),v);
        bad=me.clone();bad.name_digest[63]^=1;
        assert_ne!(reference_relation(&bad,false,&e,false,&e,[8;20]).unwrap(),v);
        for i in 0..4 { let mut parts=limbs(v.person);parts[i]^=1;assert_ne!(from_limbs(parts),v.person); }
    }
}
