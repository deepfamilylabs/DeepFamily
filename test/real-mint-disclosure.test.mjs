import {
  buildMintProfile,
  computeMintContextField,
  encodeStoryRecord,
  mintBirthCutoff,
  SNARK_SCALAR_FIELD,
  STORY_ENVELOPE_HEADER_BYTES,
} from "@deepfamily/protocol-core";
import { readFileSync } from "node:fs";
import "../hardhat-test-setup.mjs";
import { expect } from "chai";
import hre from "hardhat";
import { generateMintDisclosureProof } from "../lib/mintDisclosureProof.js";
import { generatePersonRelationProof } from "../lib/personCommitmentProof.js";
import { deployIntegratedFixture } from "./fixtures/integrated.mjs";

describe("Real mint disclosure proof", function () {
  this.timeout(90_000);

  it("mints through the generated disclosure verifier with uint8 gender packing", async () => {
    const { deepFamily, deepFamilyReader, groth16VerifierAdapter } =
      await hre.networkHelpers.loadFixture(deployIntegratedFixture);
    const [signer] = await hre.ethers.getSigners();
    const signerAddress = await signer.getAddress();
    const person = {
      fullName: "Real Disclosure Gender 255",
      derivedSecretField: 7n,
      isBirthBC: false,
      birthYear: 1990,
      birthMonth: 5,
      birthDay: 15,
      gender: 255,
    };

    const personProof = await generatePersonRelationProof(person, null, null, signerAddress);
    await deepFamily
      .connect(signer)
      .addPersonVersion(personProof.proofEnvelope, personProof.publicSignalsStruct, 0, 0);

    const personHash = personProof.person.personHash;
    await deepFamily.connect(signer).endorseVersion(personHash, 1, 0, 0);

    const birthCutoff = mintBirthCutoff((await hre.ethers.provider.getBlock("latest")).timestamp);
    const chainId = (await hre.ethers.provider.getNetwork()).chainId;
    const supplement = {
      birthPlace: "海港",
      deathYear: 2020,
      deathMonth: 11,
      deathDay: 7,
      deathPlace: "海岛",
    };
    async function prove(
      disclosureMask,
      avatar = "0x",
      nickname = "",
      versionIndex = 1,
      story = "0x",
    ) {
      const storyPayloadHash = hre.ethers.keccak256(story);
      const profile = buildMintProfile({ identity: person, nickname, disclosureMask, supplement });
      const mintContext = computeMintContextField({
        chainId,
        contractAddress: deepFamily.target,
        versionIndex,
        profile,
        avatar,
        storyPayloadHash,
      });
      const proof = await generateMintDisclosureProof(person, signerAddress, {
        birthCutoff,
        mintContext,
        disclosureMask,
      });
      return {
        proof,
        args: [
          proof.proofEnvelope,
          proof.commitments,
          versionIndex,
          birthCutoff,
          profile,
          avatar,
          story,
          storyPayloadHash,
        ],
      };
    }
    const { proof: disclosureProof, args } = await prove(2);
    expect(disclosureProof.commitments.identityCommitment).to.equal(
      personProof.person.identityCommitment,
    );
    expect(
      await groth16VerifierAdapter.verifyProof(
        1,
        disclosureProof.proofEnvelope.proofEncodingId,
        disclosureProof.proofEnvelope.proofData,
        disclosureProof.publicSignals,
      ),
    ).to.equal(true);
    expect(disclosureProof.commitments).to.have.all.keys("identityCommitment", "suiteCommitment");
    // Even a congruent but non-canonical field encoding must fail with an otherwise valid proof.
    for (const [purpose, generated] of [
      [0, personProof],
      [1, disclosureProof],
    ]) {
      const { proofEncodingId, proofData } = generated.proofEnvelope;
      for (const index of generated.publicSignals.keys()) {
        const signals = [...generated.publicSignals];
        signals[index] += SNARK_SCALAR_FIELD;
        expect(
          await groth16VerifierAdapter.verifyProof(purpose, proofEncodingId, proofData, signals),
          `purpose ${purpose}, non-canonical signal ${index}`,
        ).to.equal(false);
      }
    }
    const signalNames = [
      "identityCommitment",
      "packedDisclosureParams",
      "disclosedNameField",
      "packedDisclosedBirthGender",
      "mintContextField",
      "minter",
      "suiteCommitment",
    ];
    expect(disclosureProof.publicSignals).to.have.length(7);
    // Only gender 255 is selected. The name and every birth component must be absent.
    expect(disclosureProof.publicSignals[2]).to.equal(0n);
    expect(disclosureProof.publicSignals[3]).to.equal(255n << 1n);
    for (const [index, name] of signalNames.entries()) {
      const tamperedSignals = [...disclosureProof.publicSignals];
      tamperedSignals[index] = tamperedSignals[index] === 0n ? 1n : tamperedSignals[index] - 1n;
      expect(
        await groth16VerifierAdapter.verifyProof(
          1,
          disclosureProof.proofEnvelope.proofEncodingId,
          disclosureProof.proofEnvelope.proofData,
          tamperedSignals,
        ),
        `${name} must remain cryptographically bound to the same proof`,
      ).to.equal(false);
    }

    const mint = (...params) => deepFamily.connect(signer).mintPersonVersionNFT(...params);
    const tamper = structuredClone(args);
    tamper[4].identity.gender = 1;
    await expect(mint(...tamper)).to.be.revertedWithCustomError(deepFamily, "InvalidZKProof");
    const first = await mint(...args);
    await expect(first)
      .to.emit(deepFamily, "PersonNFTMinted")
      .withArgs(personHash, 1n, signerAddress, 1n, 2n, () => true);
    expect(await deepFamily.tokenCounter()).to.equal(1n);
    const stored = await deepFamilyReader.getNFTProfile(1);
    expect(stored.identity.gender).to.equal(255n);
    expect(stored.identity.fullName).to.equal("");
    expect(stored.identity.birthYear).to.equal(0n);
    const nameBytes = Buffer.from(person.fullName).toString("hex");
    const read = async (tx, tokenId) => {
      const receipt = await tx.wait();
      const raw = await hre.ethers.provider.getTransaction(receipt.hash);
      expect(raw.data).not.to.include(nameBytes);
      for (const log of receipt.logs) expect(log.data).not.to.include(nameBytes);
      const submitted = deepFamily.interface.decodeFunctionData("mintPersonVersionNFT", raw.data);
      expect(submitted.profile.supplement.birthPlace).to.equal("");
      expect(submitted.profile.supplement.deathPlace).to.equal("");
      expect(submitted.profile.supplement.deathYear).to.equal(0n);
      expect(submitted.profile.identity.fullName).to.equal("");
      expect(submitted.profile.identity.birthMonth).to.equal(0n);
      expect(submitted.profile.identity.birthYear).to.equal(0n);
      expect(submitted.profile.identity.birthDay).to.equal(0n);
      const unpack = (uri) => Buffer.from(uri.split(",")[1], "base64").toString();
      const metadata = JSON.parse(unpack(await deepFamily.tokenURI(tokenId)));
      expect(JSON.stringify(metadata)).not.to.include(person.fullName);
      if (submitted.avatar === "0x") {
        expect(metadata).not.to.have.property("image");
      } else {
        expect(unpack(metadata.image)).not.to.include(person.fullName);
      }
      return metadata;
    };
    const firstMeta = await read(first, 1);
    expect(firstMeta.attributes).to.deep.equal([{ trait_type: "Gender", value: "Custom (255)" }]);

    const hidden = await prove(0);
    const hiddenTx = await mint(...hidden.args);
    const hiddenMeta = await read(hiddenTx, 2);
    expect(hiddenMeta).to.deep.equal({ name: "#2" });

    const jpeg = readFileSync(new URL("./fixtures/avatar-256.jpg", import.meta.url));
    const custom = await prove(0, jpeg, "云山");
    const replaced = structuredClone(custom.args);
    replaced[5] = "0x";
    await expect(mint(...replaced)).to.be.revertedWithCustomError(deepFamily, "InvalidZKProof");
    const customTx = await mint(...custom.args);
    expect((await read(customTx, 3)).name).to.equal("云山");
    expect(await deepFamily.cumulativeDisclosureMaskByPerson(personHash)).to.equal(2n);
    expect(await deepFamily.tokenURI(1)).to.include("data:application/json;base64,");
    const content = "海棠花开。";
    const story = encodeStoryRecord({
      title: "生平",
      content,
      recordType: 0,
      attachmentURI: "",
    });
    const full = await prove(1023, jpeg, "海棠", 1, story);
    for (const change of [
      (p) => (p.identity.fullName = "Changed"),
      (p) => (p.identity.gender = 1),
      (p) => (p.identity.birthYear = 1991),
      (p) => (p.identity.birthMonth = 6),
      (p) => (p.identity.birthDay = 16),
      (p) => (p.identity.isBirthBC = true),
      (p) => (p.nickname = "Changed"),
      (p) => (p.supplement.deathYear = 2001),
    ]) {
      const changed = structuredClone(full.args);
      change(changed[4]);
      await expect(mint(...changed)).to.be.revertedWithCustomError(deepFamily, "InvalidZKProof");
    }
    const altered = structuredClone(full.args);
    altered[6][STORY_ENVELOPE_HEADER_BYTES + 2] ^= 1;
    altered[7] = hre.ethers.keccak256(altered[6]);
    await expect(mint(...altered)).to.be.revertedWithCustomError(deepFamily, "InvalidZKProof");
    await mint(...full.args);
    expect((await deepFamilyReader.getNFTProfile(4)).identity.fullName).to.equal(person.fullName);
    const unpack = (uri) => Buffer.from(uri.split(",")[1], "base64").toString();
    const fullMeta = JSON.parse(unpack(await deepFamily.tokenURI(4)));
    expect(fullMeta.name).to.equal(person.fullName);
    expect(fullMeta.description).to.equal(content);
    expect(unpack(fullMeta.image)).to.include(jpeg.toString("base64"));
    expect(fullMeta.attributes).to.deep.equal([
      { trait_type: "Full Name", value: person.fullName },
      { trait_type: "Nickname", value: "海棠" },
      { trait_type: "Gender", value: "Custom (255)" },
      { trait_type: "Birth Date", value: "1990-05-15" },
      { trait_type: "Birth Place", value: "海港" },
      { trait_type: "Death Date", value: "2020-11-07" },
      { trait_type: "Death Place", value: "海岛" },
    ]);
    expect(await deepFamily.cumulativeDisclosureMaskByPerson(personHash)).to.equal(31n);
    expect(await deepFamily.tokenURI(2)).to.not.equal(await deepFamily.tokenURI(4));
    expect(JSON.parse(unpack(await deepFamily.tokenURI(2)))).to.deep.equal(hiddenMeta);

    // Same identity, different parent reference. The history follows the person,
    // but neither that history nor a proof made for v1 can populate v2.
    const father = { ...person, fullName: "Test parent", birthYear: 1960, gender: 1 };
    const second = await generatePersonRelationProof(person, father, null, signerAddress);
    await deepFamily.addPersonVersion(second.proofEnvelope, second.publicSignalsStruct, 0, 0);
    await deepFamily.endorseVersion(personHash, 2, 0, 0);
    const wrongVersion = await prove(0);
    wrongVersion.args[2] = 2;
    await expect(mint(...wrongVersion.args)).to.be.revertedWithCustomError(
      deepFamily,
      "InvalidZKProof",
    );
    const next = await prove(0, "0x", "", 2);
    const nextMeta = await read(await mint(...next.args), 5);
    expect(nextMeta).to.deep.equal({ name: "#5" });
    expect((await deepFamilyReader.getNFTProfile(5)).disclosureMask).to.equal(0n);
    expect((await deepFamily.tokenRecord(5)).versionIndex).to.equal(2n);
    expect(await deepFamily.cumulativeDisclosureMaskByPerson(personHash)).to.equal(31n);
    expect(JSON.parse(unpack(await deepFamily.tokenURI(4)))).to.deep.equal(fullMeta);
  });

  it("checks the selected identity even if the prover rebuilds the context for a different profile", async () => {
    const { deepFamily, deepFamilyReader, groth16VerifierAdapter } =
      await hre.networkHelpers.loadFixture(deployIntegratedFixture);
    const [signer] = await hre.ethers.getSigners();
    const identity = {
      fullName: "张三",
      gender: 1,
      isBirthBC: false,
      birthYear: 1990,
      birthMonth: 5,
      birthDay: 20,
      derivedSecretField: 19n,
    };
    const registration = await generatePersonRelationProof(identity, null, null, signer.address);
    await deepFamily.addPersonVersion(
      registration.proofEnvelope,
      registration.publicSignalsStruct,
      0,
      0,
    );
    await deepFamily.endorseVersion(registration.person.personHash, 1, 0, 0);
    const birthCutoff = mintBirthCutoff((await hre.ethers.provider.getBlock("latest")).timestamp);
    const chainId = (await hre.ethers.provider.getNetwork()).chainId;
    const storyPayloadHash = hre.ethers.keccak256("0x");

    async function prepare(profile, witness = identity) {
      const mintContext = computeMintContextField({
        chainId,
        contractAddress: deepFamily.target,
        versionIndex: 1,
        profile,
        avatar: "0x",
        storyPayloadHash,
      });
      const proof = await generateMintDisclosureProof(witness, signer.address, {
        birthCutoff,
        mintContext,
        disclosureMask: profile.disclosureMask,
      });
      const { proofEncodingId, proofData } = proof.proofEnvelope;
      expect(
        await groth16VerifierAdapter.verifyProof(
          1,
          proofEncodingId,
          proofData,
          proof.publicSignals,
        ),
      ).to.equal(true);
      return [
        proof.proofEnvelope,
        proof.commitments,
        1,
        birthCutoff,
        profile,
        "0x",
        "0x",
        storyPayloadHash,
      ];
    }

    // A well-formed proof for the correct identity and the attacker's chosen context
    // must still fail when Solidity reconstructs the disclosed fields from that profile.
    for (const [field, value, disclosureMask] of [
      ["fullName", "李四", 1],
      ["gender", 2, 2],
      ["birthYear", 1991, 4],
      ["isBirthBC", true, 4],
      ["birthMonth", 6, 8],
      ["birthDay", 21, 16],
    ]) {
      const profile = buildMintProfile({
        identity: { ...identity, [field]: value },
        disclosureMask,
      });
      const args = await prepare(profile);
      await expect(deepFamily.mintPersonVersionNFT(...args)).to.be.revertedWithCustomError(
        deepFamily,
        "InvalidZKProof",
      );
    }
    const other = { ...identity, birthYear: 1991 };
    const otherArgs = await prepare(
      buildMintProfile({ identity: other, disclosureMask: 4 }),
      other,
    );
    await expect(deepFamily.mintPersonVersionNFT(...otherArgs)).to.be.revertedWithCustomError(
      deepFamily,
      "InvalidVersionIndex",
    );
    expect(await deepFamily.tokenCounter()).to.equal(0n);
    expect(
      await deepFamily.cumulativeDisclosureMaskByPerson(registration.person.personHash),
    ).to.equal(0n);

    // Every supported projection, including public gender and year without the full name.
    for (let disclosureMask = 0; disclosureMask < 32; disclosureMask++) {
      const profile = buildMintProfile({ identity, disclosureMask });
      const args = await prepare(profile);
      await deepFamily.mintPersonVersionNFT(...args);
      const stored = await deepFamilyReader.getNFTProfile(disclosureMask + 1);
      expect(stored.disclosureMask).to.equal(BigInt(disclosureMask));
      for (const [field, value] of Object.entries(profile.identity)) {
        expect(stored.identity[field], `mask ${disclosureMask}, ${field}`).to.equal(
          typeof value === "number" ? BigInt(value) : value,
        );
      }
    }
  });

  it("lets the same wallet reuse an unchanged proof across intervening mints", async () => {
    const { deepFamily, deepFamilyReader } = await hre.networkHelpers.loadFixture(deployIntegratedFixture);
    const [signer, other] = await hre.ethers.getSigners();
    const birthCutoff = mintBirthCutoff((await hre.ethers.provider.getBlock("latest")).timestamp);
    const chainId = (await hre.ethers.provider.getNetwork()).chainId;
    const storyPayloadHash = hre.ethers.keccak256("0x");
    async function register(fullName) {
      const identity = {
        fullName,
        derivedSecretField: 11n,
        birthYear: 2000,
        birthMonth: 2,
        birthDay: 29,
        isBirthBC: false,
        gender: 0,
      };
      const reg = await generatePersonRelationProof(identity, null, null, signer.address);
      await deepFamily.addPersonVersion(reg.proofEnvelope, reg.publicSignalsStruct, 0, 0);
      const { personHash } = reg.person;
      await deepFamily.endorseVersion(personHash, 1, 0, 0);
      return { identity, personHash };
    }

    async function prove({ identity }, minter = signer.address) {
      const profile = buildMintProfile({ identity, disclosureMask: 2 });
      const mintContext = computeMintContextField({
        chainId,
        contractAddress: deepFamily.target,
        versionIndex: 1,
        profile,
        avatar: "0x",
        storyPayloadHash,
      });
      const proof = await generateMintDisclosureProof(identity, minter, {
        disclosureMask: 2,
        mintContext,
        birthCutoff,
      });
      return [
        proof.proofEnvelope,
        proof.commitments,
        1,
        birthCutoff,
        profile,
        "0x",
        "0x",
        storyPayloadHash,
      ];
    }

    const first = await register("First Example");
    const second = await register("Second Example");
    const otherProof = await prove(first, other.address);
    await expect(deepFamily.mintPersonVersionNFT(...otherProof)).to.be.revertedWithCustomError(
      deepFamily,
      "InvalidZKProof",
    );
    const firstArgs = await prove(first);
    const secondArgs = await prove(second);
    await deepFamily.mintPersonVersionNFT(...firstArgs);
    await deepFamily.mintPersonVersionNFT(...secondArgs);

    // Public zero (unknown) and hidden gender have the same packed value, but different masks.
    const hidden = structuredClone(firstArgs);
    hidden[4].disclosureMask = 0;
    await expect(deepFamily.mintPersonVersionNFT(...hidden)).to.be.revertedWithCustomError(
      deepFamily,
      "InvalidZKProof",
    );
    const changed = structuredClone(firstArgs);
    changed[4].nickname = "Another alias";
    await expect(deepFamily.mintPersonVersionNFT(...changed)).to.be.revertedWithCustomError(
      deepFamily,
      "InvalidZKProof",
    );
    await expect(
      deepFamily.connect(other).mintPersonVersionNFT(...firstArgs),
    ).to.be.revertedWithCustomError(deepFamily, "MustEndorseVersionFirst");
    await expect(deepFamily.mintPersonVersionNFT(...firstArgs))
      .to.emit(deepFamily, "PersonNFTMinted")
      .withArgs(first.personHash, 3n, signer.address, 1n, 2n, () => true);
    expect(await deepFamily.tokenCounter()).to.equal(3n);
    expect(await deepFamilyReader.getNFTProfile(3)).to.deep.equal(await deepFamilyReader.getNFTProfile(1));
    expect(await deepFamily.tokenURI(3)).not.to.equal(await deepFamily.tokenURI(1));
    expect((await deepFamily.tokenRecord(2)).personHash).to.equal(second.personHash);
    const raw = await deepFamily.tokenURI(2);
    const meta = JSON.parse(Buffer.from(raw.split(",")[1], "base64").toString());
    expect(meta.attributes).to.deep.equal([{ trait_type: "Gender", value: "Unknown" }]);
  });

  it("enforces the age boundary even with an empty disclosure mask", async () => {
    const [signer] = await hre.ethers.getSigners();
    const person = {
      fullName: "Test",
      derivedSecretField: 7n,
      isBirthBC: false,
      birthYear: 2008,
      birthMonth: 3,
      birthDay: 2,
      gender: 0,
    };
    const prove = (identity, birthCutoff) =>
      generateMintDisclosureProof(identity, signer.address, {
        birthCutoff,
        disclosureMask: 0,
        mintContext: 1n,
      });
    await expect(prove(person, 20080301)).to.be.rejected;
    await prove(person, 20080302);
    await prove({ ...person, birthYear: 0 }, 20080301);
    await prove({ ...person, birthMonth: 0 }, 20080101);
    await prove({ ...person, isBirthBC: true }, 20080101);
  });
});
