pragma circom 2.2.3;

include "lib/identity.circom";
include "lib/partial_date.circom";

// The verifier reconstructs these seven public signals from the mint transaction.
// Only the two commitments are supplied separately from the actual public profile.
template MintDisclosure() {
    signal input nameField;
    signal input derivedSecretField;
    signal input packedBirthGenderField;
    signal input minterAddress;
    signal input selfSuiteId;
    signal input disclosureMask;
    signal input birthCutoff;
    signal input mintContext;

    signal output identityCommitment;
    signal output packedDisclosureParams;
    signal output disclosedNameField;
    signal output packedDisclosedBirthGender;
    signal output mintContextField;
    signal output minter;
    signal output suiteCommitment;

    component minterBits = Num2Bits(160);
    minterBits.in <== minterAddress;
    minter <== minterAddress;
    component suite = AtomicSuiteCommitment();
    suite.suiteId <== selfSuiteId;
    suiteCommitment <== suite.suiteCommitment;
    component noSuite = IsZero();
    noSuite.in <== selfSuiteId;
    noSuite.out === 0;
    component noSecret = IsZero();
    noSecret.in <== derivedSecretField;
    noSecret.out === 0;

    // Decode each slice and require canonical packing through the same core as registration.
    signal year;
    signal month;
    signal day;
    signal gender;
    signal bc;
    year <-- packedBirthGenderField >> 25;
    month <-- (packedBirthGenderField >> 17) & 255;
    day <-- (packedBirthGenderField >> 9) & 255;
    gender <-- (packedBirthGenderField >> 1) & 255;
    bc <-- packedBirthGenderField & 1;
    component core = IdentityCommitmentCore();
    core.nameField <== nameField;
    core.derivedSecretField <== derivedSecretField;
    core.birthYear <== year;
    core.birthMonth <== month;
    core.birthDay <== day;
    core.gender <== gender;
    core.isBirthBC <== bc;
    core.suiteCommitment <== suiteCommitment;
    core.packedBirthGenderField === packedBirthGenderField;
    identityCommitment <== core.identityCommitment;

    component birthDate = PartialDate();
    birthDate.year <== year;
    birthDate.month <== month;
    birthDate.day <== day;
    birthDate.bc <== bc;

    // Enforce age using the private date even when all fields are hidden.
    // BCE and unknown years are exempt. An unknown month suppresses the day for age only.
    component cutoffBits = Num2Bits(32);
    cutoffBits.in <== birthCutoff;
    component unknownYear = IsZero();
    unknownYear.in <== year;
    component unknownMonth = IsZero();
    unknownMonth.in <== month;
    component dateOK = LessEqThan(32);
    dateOK.in[0] <== year * 10000 + month * 100 + day * (1 - unknownMonth.out);
    dateOK.in[1] <== birthCutoff;
    signal needsCheck <== (1 - bc) * (1 - unknownYear.out);
    needsCheck * (1 - dateOK.out) === 0;

    component mask = Num2Bits(10);
    mask.in <== disclosureMask;
    disclosedNameField <== nameField * mask.out[0];
    signal visibleGender <== gender * mask.out[1];
    signal visibleYearEra <== (year * 33554432 + bc) * mask.out[2];
    signal visibleMonth <== month * mask.out[3];
    signal visibleDay <== day * mask.out[4];

    // Domain [0..15], mask [16..25], UTC birth cutoff [26..57].
    packedDisclosureParams <== 1003 + disclosureMask * 65536 + birthCutoff * 67108864;
    // Preserve registration bit positions and zero all undisclosed components.
    packedDisclosedBirthGender <== visibleYearEra + visibleMonth * 131072 + visibleDay * 512 + visibleGender * 2;

    // Solidity recomputes the context from this deployment, version and public payload.
    // Include a nonlinear constraint so the optimizer cannot drop a pass-through signal.
    mintContextField <== mintContext;
    signal contextSquared <== mintContextField * mintContextField;
}

component main = MintDisclosure();
