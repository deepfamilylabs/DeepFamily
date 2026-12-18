import fs from "node:fs";
import assert from "node:assert/strict";
import { computeMintDisclosureFields } from "@deepfamily/protocol-core";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  parseCircuitArguments,
  selectCircuitNames,
} from "../../scripts/lib/zkCircuitSelection.mjs";
import { assertConstraintViolation } from "./constraint_assertions.mjs";
import { calculateCircuitProofIsolated, calculateWitnessIsolated } from "./witness_helper.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const readFixture = (name) =>
  JSON.parse(fs.readFileSync(path.join(__dirname, "proof", name), "utf8"));

// Input, artifact and verification errors must fail the case, not pass it as rejected.
async function expectRejected(label, operation) {
  try {
    await assertConstraintViolation(operation);
  } catch (error) {
    throw new Error(`${label}: expected a circuit constraint failure`, { cause: error });
  }
  console.log(`PASS: ${label}`);
}

const MAX_UINT32 = (1n << 32n) - 1n;
const MAX_UINT160 = (1n << 160n) - 1n;
const SNARK_FIELD = 21888242871839275222246405745257275088548364400416034343698204186575808495617n;

const withPresentParent = (input, role) => {
  const result = {
    ...input,
    [`has${role[0].toUpperCase()}${role.slice(1)}`]: 1,
    [`${role}SuiteId`]: input.selfSuiteId,
  };
  for (const field of [
    "nameField",
    "derivedSecretField",
    "isBirthBC",
    "birthYear",
    "birthMonth",
    "birthDay",
    "gender",
  ]) {
    result[`${role}${field[0].toUpperCase()}${field.slice(1)}`] = input[field];
  }
  return result;
};

async function runPersonConstraintTests() {
  const personInput = readFixture("person_commitment_input.json");
  const personResult = await calculateWitnessIsolated(personInput);
  if (personResult.publicSignals.length !== 4) {
    throw new Error(
      `PersonRelation must expose exactly 4 signals, got ${personResult.publicSignals.length}`,
    );
  }
  console.log("PASS: PersonRelation valid four-signal proof");

  const invalidDate = { birthYear: 1900, birthMonth: 2, birthDay: 29, isBirthBC: 0 };
  await expectRejected("invalid birth date at registration", () =>
    calculateWitnessIsolated({ ...personInput, ...invalidDate }),
  );
  for (const role of ["father", "mother"]) {
    const withParent = withPresentParent(personInput, role);
    await expectRejected("invalid " + role + " birth date", () =>
      calculateWitnessIsolated({
        ...withParent,
        [role + "BirthMonth"]: 4,
        [role + "BirthDay"]: 31,
      }),
    );
  }
  const maximumPersonInput = {
    ...personInput,
    selfSuiteId: MAX_UINT32.toString(),
    submitter: MAX_UINT160.toString(),
  };
  const maximumPerson = await calculateWitnessIsolated(maximumPersonInput);
  const expectedPacked = MAX_UINT160 + (MAX_UINT32 << 160n);
  if (maximumPerson.publicSignals[3] !== expectedPacked.toString()) {
    throw new Error("PersonRelation maximum uint160/uint32 packed signal changed");
  }
  console.log("PASS: PersonRelation accepts exact uint160/uint32 maxima");

  // All three roles instantiate IdentityCommitmentCore. Present parents ensure
  // rejection comes from its month constraint, not the canonical null mask.
  for (const [role, input, monthField] of [
    ["self", personInput, "birthMonth"],
    ["father", withPresentParent(personInput, "father"), "fatherBirthMonth"],
    ["mother", withPresentParent(personInput, "mother"), "motherBirthMonth"],
  ]) {
    for (const birthMonth of [0, 12]) {
      await calculateWitnessIsolated({ ...input, [monthField]: birthMonth });
      console.log(`PASS: PersonRelation accepts ${role} birthMonth == ${birthMonth}`);
    }
    await expectRejected(`PersonRelation rejects ${role} birthMonth > 12`, () =>
      calculateWitnessIsolated({ ...input, [monthField]: 13 }),
    );
    // The old comparator accepted these negative field representatives because
    // its input was not independently constrained to the advertised bit width.
    for (const offset of [3n, 2n, 1n]) {
      await expectRejected(`PersonRelation rejects ${role} birthMonth == p-${offset}`, () =>
        calculateWitnessIsolated({
          ...input,
          [monthField]: (SNARK_FIELD - offset).toString(),
        }),
      );
    }
  }
  await expectRejected("PersonRelation rejects birthDay > 31", () =>
    calculateWitnessIsolated({ ...personInput, birthDay: 32 }),
  );
  await expectRejected("PersonRelation rejects selfSuiteId == 0", () =>
    calculateWitnessIsolated({ ...personInput, selfSuiteId: 0 }),
  );
  await expectRejected("PersonRelation rejects a 161-bit submitter", () =>
    calculateWitnessIsolated({ ...personInput, submitter: (1n << 160n).toString() }),
  );
  await expectRejected("PersonRelation rejects a 33-bit selfSuiteId", () =>
    calculateWitnessIsolated({ ...personInput, selfSuiteId: (1n << 32n).toString() }),
  );
}

async function runDisclosureConstraintTests() {
  const disclosureInput = readFixture("mint_disclosure_input.json");
  const disclosureResult = await calculateCircuitProofIsolated(disclosureInput, "mint_disclosure");
  if (disclosureResult.publicSignals.length !== 7) {
    throw new Error(
      `MintDisclosure must expose exactly 7 signals, got ${disclosureResult.publicSignals.length}`,
    );
  }
  console.log("PASS: MintDisclosure valid seven-signal proof");

  // Exercise the private birth gate with an all-hidden profile. A masked year must
  // never become an "unknown year" exemption in the age proof.
  const pack = (year, month, day, bc = 0) =>
    String(year * 33554432 + month * 131072 + day * 512 + 2 + bc);
  const hidden = {
    ...disclosureInput,
    disclosureMask: 0,
    packedBirthGenderField: pack(2008, 1, 1),
    birthCutoff: 20080101,
  };
  const prove = (input) => calculateCircuitProofIsolated(input, "mint_disclosure");
  const onBirthday = await prove(hidden);
  const checkProjection = (result, input) => {
    const fields = computeMintDisclosureFields(input);
    assert.deepEqual(
      result.publicSignals.slice(1, 5),
      [
        fields.packedDisclosureParams,
        fields.disclosedNameField,
        fields.packedDisclosedBirthGender,
        fields.mintContextField,
      ].map(String),
    );
  };
  checkProjection(onBirthday, hidden);
  for (const [label, packedBirthGenderField] of [
    ["BCE", pack(2020, 2, 1, 1)],
    ["unknown year", pack(0, 5, 17)],
    ["unknown month", pack(2008, 0, 31)],
    ["unknown day", pack(2008, 1, 0)],
    ["leap day", pack(2000, 2, 29)],
    ["unknown leap year", pack(0, 2, 29)],
    ["1 BCE", pack(1, 2, 29, 1)],
  ]) {
    const result = await prove({ ...hidden, nameField: "77", packedBirthGenderField });
    assert.notEqual(result.publicSignals[0], onBirthday.publicSignals[0], label);
    assert.deepEqual(result.publicSignals.slice(1), onBirthday.publicSignals.slice(1), label);
  }
  for (const [label, values] of [
    ["invalid leap day", { packedBirthGenderField: pack(1900, 2, 29) }],
    ["invalid BCE leap day", { packedBirthGenderField: pack(4, 2, 29, 1) }],
    ["invalid short month", { packedBirthGenderField: pack(2000, 6, 31) }],
    ["invalid unknown year", { packedBirthGenderField: pack(0, 2, 30) }],
    ["hidden minor", { packedBirthGenderField: pack(2008, 1, 2) }],
    ["non-canonical month", { packedBirthGenderField: pack(2007, 13, 1) }],
    ["non-canonical day", { packedBirthGenderField: pack(2007, 1, 32) }],
    ["unknown field bit", { disclosureMask: 1024 }],
    ["zero derived secret", { derivedSecretField: 0 }],
    ["cutoff overflow", { birthCutoff: "4294967296" }],
  ]) {
    await expectRejected(`MintDisclosure rejects ${label}`, () => prove({ ...hidden, ...values }));
  }
  for (const disclosureMask of [1, 2, 4, 8, 16, 1023]) {
    const input = { ...hidden, disclosureMask, packedBirthGenderField: pack(1998, 4, 9, 1) };
    const result = await prove(input);
    checkProjection(result, input);
  }
  console.log("PASS: MintDisclosure private age gate and field projection");

  const maximumDisclosure = await calculateCircuitProofIsolated(
    {
      ...disclosureInput,
      minterAddress: MAX_UINT160.toString(),
      selfSuiteId: MAX_UINT32.toString(),
    },
    "mint_disclosure",
  );
  if (maximumDisclosure.publicSignals[5] !== MAX_UINT160.toString()) {
    throw new Error("MintDisclosure maximum uint160 minter changed");
  }
  console.log("PASS: MintDisclosure accepts exact uint160/uint32 maxima");

  await expectRejected("MintDisclosure rejects selfSuiteId == 0", () =>
    calculateCircuitProofIsolated({ ...disclosureInput, selfSuiteId: 0 }, "mint_disclosure"),
  );
  await expectRejected("MintDisclosure rejects a 33-bit selfSuiteId", () =>
    calculateCircuitProofIsolated(
      { ...disclosureInput, selfSuiteId: (1n << 32n).toString() },
      "mint_disclosure",
    ),
  );
  await expectRejected("MintDisclosure rejects a 161-bit minter", () =>
    calculateCircuitProofIsolated(
      { ...disclosureInput, minterAddress: (1n << 160n).toString() },
      "mint_disclosure",
    ),
  );
}

async function runCircuitConstraintTests(argv = process.argv.slice(2)) {
  const parsed = parseCircuitArguments(argv);
  if (parsed.help) {
    console.log(
      "Usage: node circuits/test/test_circuit_constraints.js --circuit <all|person|disclosure>",
    );
    return;
  }
  for (const circuit of selectCircuitNames(parsed.circuit)) {
    if (circuit === "person") await runPersonConstraintTests();
    if (circuit === "disclosure") await runDisclosureConstraintTests();
  }
}

runCircuitConstraintTests().then(
  () => {
    console.log("All fresh-v1 circuit range tests passed.");
    process.exit(0);
  },
  (error) => {
    console.error(error);
    process.exit(1);
  },
);
