import "../hardhat-test-setup.mjs";
import { expect } from "chai";
import assert from "node:assert/strict";
import { deployIntegratedFixture } from "./fixtures/integrated.mjs";
import hre from "hardhat";
import { generatePersonRelationProof } from "../lib/personCommitmentProof.js";
describe("Real person commitment proof", function () {
  this.timeout(120_000);

  it("supports registering either declared parent later with the same identity", async () => {
    const { deepFamily, lineageIndex } =
      await hre.networkHelpers.loadFixture(deployIntegratedFixture);
    const [signer] = await hre.ethers.getSigners();
    const person = {
      fullName: "Child",
      derivedSecretField: 11n,
      isBirthBC: false,
      birthYear: 1990,
      birthMonth: 1,
      birthDay: 1,
      gender: 1,
    };
    const father = { ...person, fullName: "Father", derivedSecretField: 21n, birthYear: 1960 };
    const mother = { ...person, fullName: "Mother", derivedSecretField: 31n, birthYear: 1962 };
    const options = {};
    for (const parents of [
      [{ ...father, derivedSecretField: 0n }, null],
      [null, { ...mother, derivedSecretField: 0n }],
    ]) {
      await assert.rejects(
        generatePersonRelationProof(person, ...parents, signer.address, options),
        /Assert Failed|constraint|Error in template/i,
      );
    }
    const child = await generatePersonRelationProof(
      person,
      father,
      mother,
      signer.address,
      options,
    );
    await deepFamily.addPersonVersion(
      child.proofEnvelope,
      child.publicSignalsStruct,
      0,
      0,
    );
    for (const [parent, commitment] of [
      [father, child.publicSignalsStruct.fatherIdentityCommitment],
      [mother, child.publicSignalsStruct.motherIdentityCommitment],
    ]) {
      const proof = await generatePersonRelationProof(parent, null, null, signer.address, options);
      expect(proof.publicSignalsStruct.identityCommitment).to.equal(commitment);
      await deepFamily.addPersonVersion(
        proof.proofEnvelope,
        proof.publicSignalsStruct,
        0,
        0,
      );
      expect(await lineageIndex.identityCommitmentOf(proof.person.personHash)).to.equal(commitment);
    }
  });

  it("rejects a zero self secret and binds all four public signals", async () => {
    const { deepFamily, groth16VerifierAdapter } =
      await hre.networkHelpers.loadFixture(deployIntegratedFixture);
    const [signer] = await hre.ethers.getSigners();
    const signerAddress = await signer.getAddress();
    const person = {
      fullName: "Custom Gender 255",
      derivedSecretField: 7n,
      isBirthBC: false,
      birthYear: 1990,
      birthMonth: 5,
      birthDay: 15,
      gender: 255,
    };
    await assert.rejects(
      generatePersonRelationProof(
        { ...person, derivedSecretField: 0n },
        null,
        null,
        signerAddress,
        {
        },
      ),
      /Assert Failed|constraint|Error in template/i,
    );
    const generated = await generatePersonRelationProof(person, null, null, signerAddress, {
    });

    expect(generated.input.derivedSecretField).to.equal("7");
    expect(
      await groth16VerifierAdapter.verifyProof(
        0,
        generated.proofEnvelope.proofEncodingId,
        generated.proofEnvelope.proofData,
        generated.publicSignals,
      ),
    ).to.equal(true);
    const signalNames = [
      "identityCommitment",
      "fatherIdentityCommitment",
      "motherIdentityCommitment",
      "submitterAndSelfSuiteId",
    ];
    for (const [index, name] of signalNames.entries()) {
      const tamperedSignals = [...generated.publicSignals];
      tamperedSignals[index] = tamperedSignals[index] === 0n ? 1n : tamperedSignals[index] - 1n;
      expect(
        await groth16VerifierAdapter.verifyProof(
          0,
          generated.proofEnvelope.proofEncodingId,
          generated.proofEnvelope.proofData,
          tamperedSignals,
        ),
        `${name} must remain cryptographically bound to the same proof`,
      ).to.equal(false);
    }

    const tamperedPublicSignals = {
      ...generated.publicSignalsStruct,
      fatherIdentityCommitment: 1n,
    };
    await expect(
      deepFamily
        .connect(signer)
        .addPersonVersion(
          generated.proofEnvelope,
          tamperedPublicSignals,
          0,
          0,
        ),
    ).to.be.revertedWithCustomError(deepFamily, "InvalidZKProof");

    await expect(
      deepFamily
        .connect(signer)
        .addPersonVersion(
          generated.proofEnvelope,
          generated.publicSignalsStruct,
          0,
          0,
        ),
    ).to.emit(deepFamily, "PersonHashZKVerified");
  });

  it("accepts a self=2/father=1/mother=1 proof through the generated Solidity verifier", async () => {
    const { deepFamily } = await hre.networkHelpers.loadFixture(deployIntegratedFixture);
    const [signer] = await hre.ethers.getSigners();
    const signerAddress = await signer.getAddress();
    const person = {
      fullName: "Mixed Suite Child",
      derivedSecretField: 101n,
      isBirthBC: false,
      birthYear: 2001,
      birthMonth: 2,
      birthDay: 3,
      gender: 2,
    };
    const father = {
      fullName: "Mixed Suite Father",
      derivedSecretField: 202n,
      isBirthBC: false,
      birthYear: 1970,
      birthMonth: 4,
      birthDay: 5,
      gender: 1,
    };
    const mother = {
      fullName: "Mixed Suite Mother",
      derivedSecretField: 303n,
      isBirthBC: false,
      birthYear: 1972,
      birthMonth: 6,
      birthDay: 7,
      gender: 2,
    };
    const generated = await generatePersonRelationProof(person, father, mother, signerAddress, {
      selfSuiteId: 2,
      fatherSuiteId: 1,
      motherSuiteId: 1,
    });

    expect(generated.selfSuiteId).to.equal(2n);
    expect(generated.fatherSuiteId).to.equal(1n);
    expect(generated.motherSuiteId).to.equal(1n);
    expect(generated.publicSignalsStruct.fatherIdentityCommitment).not.to.equal(0n);
    expect(generated.publicSignalsStruct.motherIdentityCommitment).not.to.equal(0n);

    await expect(
      deepFamily
        .connect(signer)
        .addPersonVersion(
          generated.proofEnvelope,
          generated.publicSignalsStruct,
          0,
          0,
        ),
    )
      .to.emit(deepFamily, "PersonHashZKVerified")
      .withArgs(generated.person.personHash, signerAddress);

    const index = await hre.ethers.getContractAt(
      "DeepFamilyLineageIndex",
      await deepFamily.lineageIndex(),
    );
    expect((await index.getVersionPage(0, 1))[0].identitySuiteId).to.equal(2n);
    expect((await index.versionParents(generated.person.personHash, 1)).identitySuiteId).to.equal(
      2n,
    );
    expect(await deepFamily.personVersionsCount(generated.person.personHash)).to.equal(1n);
    const stored = await deepFamily.personVersionAt(generated.person.personHash, 0);
    expect(stored.fatherHash).to.equal(generated.father.personHash);
    expect(stored.motherHash).to.equal(generated.mother.personHash);
    expect(stored.fatherVersionIndex).to.equal(0n);
    expect(stored.motherVersionIndex).to.equal(0n);
  });
});
