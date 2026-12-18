import { expect } from "chai";
import {
  MINT_DISCLOSURE_V1_PUBLIC_SIGNAL_SPEC,
  PERSON_RELATION_V1_PUBLIC_SIGNAL_SPEC,
  decodeMintDisclosurePublicSignals,
  decodePersonRelationPublicSignals,
  getPublicSignalSpec,
  getPublicSignalSpecByPurpose,
  normalizePublicSignalsForSpec,
} from "@deepfamily/protocol-core";

describe("fresh-v1 public signal specs", function () {
  it("freezes the PersonRelation four-signal ABI", function () {
    expect(PERSON_RELATION_V1_PUBLIC_SIGNAL_SPEC).to.include({
      name: "person-relation-v1",
      purpose: "PersonRelation",
      length: 4,
    });
    expect(PERSON_RELATION_V1_PUBLIC_SIGNAL_SPEC.fieldOrder).to.deep.equal([
      "identityCommitment",
      "fatherIdentityCommitment",
      "motherIdentityCommitment",
      "submitterAndSelfSuiteId",
    ]);
  });

  it("freezes the MintDisclosure seven-signal ABI", function () {
    expect(MINT_DISCLOSURE_V1_PUBLIC_SIGNAL_SPEC).to.include({
      name: "mint-disclosure-v1",
      purpose: "MintDisclosure",
      length: 7,
    });
    expect(MINT_DISCLOSURE_V1_PUBLIC_SIGNAL_SPEC.fieldOrder).to.deep.equal([
      "identityCommitment",
      "packedDisclosureParams",
      "disclosedNameField",
      "packedDisclosedBirthGender",
      "mintContextField",
      "minter",
      "suiteCommitment",
    ]);
  });

  it("resolves specs only by the fresh-v1 names and purposes", function () {
    expect(getPublicSignalSpec("person-relation-v1")).to.equal(
      PERSON_RELATION_V1_PUBLIC_SIGNAL_SPEC,
    );
    expect(getPublicSignalSpecByPurpose("MintDisclosure")).to.equal(
      MINT_DISCLOSURE_V1_PUBLIC_SIGNAL_SPEC,
    );
    expect(() => getPublicSignalSpec("person-commitment-v2")).to.throw(
      /Unknown public signal spec/,
    );
    expect(() => getPublicSignalSpecByPurpose("PersonCommitment")).to.throw(
      /Unknown public signal purpose/,
    );
  });

  it("normalizes only exact-length vectors", function () {
    expect(() => normalizePublicSignalsForSpec(["1", 2, 3], { name: "demo", length: 2 })).to.throw(
      /length mismatch/,
    );
    expect(normalizePublicSignalsForSpec(["1", 2], { name: "demo", length: 2 })).to.deep.equal([
      1n,
      2n,
    ]);
  });

  it("decodes both frozen orders", function () {
    expect(decodePersonRelationPublicSignals(["11", "22", "33", "44"])).to.deep.equal({
      identityCommitment: 11n,
      fatherIdentityCommitment: 22n,
      motherIdentityCommitment: 33n,
      submitterAndSelfSuiteId: 44n,
    });
    expect(
      decodeMintDisclosurePublicSignals(["11", "22", "23", "24", "25", "33", "44"]),
    ).to.deep.equal({
      identityCommitment: 11n,
      packedDisclosureParams: 22n,
      disclosedNameField: 23n,
      packedDisclosedBirthGender: 24n,
      mintContextField: 25n,
      minter: 33n,
      suiteCommitment: 44n,
    });
  });
});
