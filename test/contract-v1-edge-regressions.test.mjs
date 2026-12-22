import "../hardhat-test-setup.mjs";
import { expect } from "chai";
import hre from "hardhat";
import { deployIntegratedFixture } from "./fixtures/integrated.mjs";
import {
  STUB_CIRCUIT_ID,
  addPerson,
  makeAddPersonPublicSignals,
  makeStubProof,
  makeTestPerson,
  setupStubVerifiers,
} from "./helpers/testHelper.mjs";
const PERSON_RELATION = 0;
const SECOND_PERSON_CIRCUIT_ID = STUB_CIRCUIT_ID + 1;
function parameterSnapshot(parameter) {
  const snapshot = {
    name: parameter.name,
    type: parameter.type,
    internalType: parameter.internalType,
  };
  if (Object.hasOwn(parameter, "indexed")) snapshot.indexed = parameter.indexed;
  if (parameter.components) {
    snapshot.components = parameter.components.map(parameterSnapshot);
  }
  return snapshot;
}

function abiEntry(abi, type, name) {
  const matches = abi.filter((entry) => entry.type === type && entry.name === name);
  expect(matches, `${type} ${name}`).to.have.length(1);
  return matches[0];
}

function scalar(name, type, internalType = type) {
  return { name, type, internalType };
}

function eventField(name, type, indexed, internalType = type) {
  return { name, type, internalType, indexed };
}

function tuple(name, internalType, components) {
  return { name, type: "tuple", internalType, components };
}

function allParameterNames(abi) {
  const names = [];
  const visit = (parameter) => {
    if (parameter.name) names.push(parameter.name);
    parameter.components?.forEach(visit);
  };
  for (const entry of abi) {
    entry.inputs?.forEach(visit);
    entry.outputs?.forEach(visit);
  }
  return names;
}

async function deployStubAdapter() {
  const PersonVerifier = await hre.ethers.getContractFactory(
    "contracts/test/StubPersonCommitmentVerifier.sol:StubPersonCommitmentVerifier",
  );
  const personVerifier = await PersonVerifier.deploy(true);
  await personVerifier.waitForDeployment();

  const DisclosureVerifier = await hre.ethers.getContractFactory(
    "contracts/test/StubMintDisclosureVerifier.sol:StubMintDisclosureVerifier",
  );
  const disclosureVerifier = await DisclosureVerifier.deploy(true);
  await disclosureVerifier.waitForDeployment();

  const Adapter = await hre.ethers.getContractFactory("Groth16VerifierAdapter");
  const adapter = await Adapter.deploy(
    await personVerifier.getAddress(),
    await disclosureVerifier.getAddress(),
    Array(8).fill(hre.ethers.ZeroAddress),
  );
  await adapter.waitForDeployment();
  return adapter;
}

describe("fresh-v1 contract edge regressions", function () {
  this.timeout(180_000);

  describe("DeepFamilyReader constructor bindings", () => {
    it("rejects an already-bound Archive without the summary interface", async () => {
      const source = await hre.ethers.deployContract("MutableArchiveSourceMock");
      const legacy = await hre.ethers.deployContract("ArchiveBindingMock", [
        source.target, hre.ethers.id("deepfamily.archive.v1"), 3,
      ]);
      await source.setArchive(legacy.target);
      const Reader = await hre.ethers.getContractFactory("DeepFamilyReader");
      await expect(Reader.deploy(source.target)).to.be.revertedWithCustomError(
        Reader, "InvalidArchiveAddress",
      );
    });

    it("rejects a codeless Archive returned by an otherwise callable source", async () => {
      const [, eoa] = await hre.ethers.getSigners();
      const Source = await hre.ethers.getContractFactory("MutableArchiveSourceMock");
      const source = await Source.deploy();
      await source.waitForDeployment();
      await source.setArchive(await eoa.getAddress());

      const Reader = await hre.ethers.getContractFactory("DeepFamilyReader");
      await expect(Reader.deploy(await source.getAddress())).to.be.revertedWithCustomError(
        Reader,
        "InvalidArchiveAddress",
      );
    });

    it("rejects an Archive whose immutable reverse binding names another source", async () => {
      const Source = await hre.ethers.getContractFactory("MutableArchiveSourceMock");
      const source = await Source.deploy();
      const otherSource = await Source.deploy();
      await Promise.all([source.waitForDeployment(), otherSource.waitForDeployment()]);

      const Archive = await hre.ethers.getContractFactory("DeepFamilyArchive");
      const wrongArchive = await Archive.deploy(await otherSource.getAddress());
      await wrongArchive.waitForDeployment();
      await source.setArchive(await wrongArchive.getAddress());

      const Reader = await hre.ethers.getContractFactory("DeepFamilyReader");
      await expect(Reader.deploy(await source.getAddress())).to.be.revertedWithCustomError(
        Reader,
        "ArchiveBindingMismatch",
      );
    });

    it("rejects truncated pages and refuses an incompatible source at deployment", async () => {
      const source = await hre.ethers.deployContract("MutableArchiveSourceMock");
      const archive = await hre.ethers.deployContract("DeepFamilyArchive", [source.target]);
      await source.setArchive(archive.target);
      const Reader = await hre.ethers.getContractFactory("DeepFamilyReader");
      const reader = await Reader.deploy(source.target);
      await expect(reader.listVersionEndorsements(hre.ethers.id("x"), 0, 1, hre.ethers.ZeroAddress))
        .to.be.revertedWithCustomError(reader, "InvalidBatchResult");
      await expect(reader.getVersionLinks([[hre.ethers.id("x"), 1]]))
        .to.be.revertedWithCustomError(reader, "InvalidBatchResult");
      await source.disableLinks();
      await expect(Reader.deploy(source.target)).to.be.revertedWithCustomError(
        Reader, "InvalidDeepFamilyAddress",
      );
      await source.markOutdated();
      await expect(Reader.deploy(source.target)).to.be.revertedWithCustomError(
        Reader, "InvalidDeepFamilyAddress",
      );
    });

    it("rejects existence bits for versions that were not requested", async () => {
      const source = await hre.ethers.deployContract("MutableArchiveSourceMock");
      const archive = await hre.ethers.deployContract("DeepFamilyArchive", [source.target]);
      await source.setArchive(archive.target);
      const reader = await hre.ethers.deployContract("DeepFamilyReader", [source.target]);
      const viewer = hre.ethers.ZeroAddress;
      const reads = [
        () => reader.getVersionSummaries([], viewer),
        () => reader.getVersionDetailsBatch([], viewer),
        () => reader.getVersionLinks([]),
      ];
      for (const read of reads) await read();
      await source.setExisting(1);
      for (const read of reads)
        await expect(read()).to.be.revertedWithCustomError(reader, "InvalidBatchResult");
    });

    it("rejects inconsistent mint and endorsement summaries before reading more data", async () => {
      const source = await hre.ethers.deployContract("MutableArchiveSourceMock");
      const archive = await hre.ethers.deployContract("DeepFamilyArchive", [source.target]);
      await source.setArchive(archive.target);
      const reader = await hre.ethers.deployContract("DeepFamilyReader", [source.target]);
      const hash = hre.ethers.id("inconsistent");
      await expect(reader.getLineageEndorsement(hash, source.target))
        .to.be.revertedWithCustomError(reader, "InvalidBatchResult");
      await expect(reader.listVersionTokens(hash, 1, 0, 0))
        .to.be.revertedWithCustomError(reader, "InvalidBatchResult");
      await source.markOutdated();
      await expect(reader.listVersionTokens(hash, 1, 0, 0))
        .to.be.revertedWithCustomError(reader, "InvalidBatchResult");
    });

    it("rejects an archive read if the source reports a zero token owner", async () => {
      const source = await hre.ethers.deployContract("MutableArchiveSourceMock");
      const archive = await hre.ethers.deployContract("DeepFamilyArchive", [source.target]);
      await source.setArchive(archive.target);
      const reader = await hre.ethers.deployContract("DeepFamilyReader", [source.target]);
      for (const read of [
        () => reader.getStorySummaries([1n]),
        () => reader.getStoryState(1n),
        () => reader.getStoryRecordRef(1n, 0n),
        () => reader.listStoryRecords(1n, 0n, 1n),
      ]) {
        await expect(read())
          .to.be.revertedWithCustomError(reader, "ERC721NonexistentToken")
          .withArgs(1n);
      }
    });

    it("keeps the constructor-selected Archive immutable if the source getter later changes", async () => {
      const Source = await hre.ethers.getContractFactory("MutableArchiveSourceMock");
      const source = await Source.deploy();
      await source.waitForDeployment();
      const sourceAddress = await source.getAddress();

      const Archive = await hre.ethers.getContractFactory("DeepFamilyArchive");
      const originalArchive = await Archive.deploy(sourceAddress);
      const laterArchive = await Archive.deploy(sourceAddress);
      await Promise.all([originalArchive.waitForDeployment(), laterArchive.waitForDeployment()]);
      await source.setArchive(await originalArchive.getAddress());

      const Reader = await hre.ethers.getContractFactory("DeepFamilyReader");
      const reader = await Reader.deploy(sourceAddress);
      await reader.waitForDeployment();
      await source.setArchive(await laterArchive.getAddress());

      expect(await source.archive()).to.equal(await laterArchive.getAddress());
      expect(await reader.DEEP_FAMILY()).to.equal(sourceAddress);
      expect(await reader.ARCHIVE()).to.equal(await originalArchive.getAddress());
    });
  });

  describe("per-purpose permanent verifier routes", () => {
    it("keeps two PersonRelation circuit routes usable and rejects replacing either route", async () => {
      const { deepFamily } = await hre.networkHelpers.loadFixture(deployIntegratedFixture);
      const [signer] = await hre.ethers.getSigners();
      const first = await setupStubVerifiers(hre.ethers, deepFamily);
      const secondAdapter = await deployStubAdapter();
      const firstAddress = await first.adapter.getAddress();
      const secondAddress = await secondAdapter.getAddress();

      await deepFamily.setCircuitVerifier(PERSON_RELATION, SECOND_PERSON_CIRCUIT_ID, secondAddress);
      expect(await deepFamily.verifierRegistry(PERSON_RELATION, STUB_CIRCUIT_ID)).to.equal(
        firstAddress,
      );
      expect(await deepFamily.verifierRegistry(PERSON_RELATION, SECOND_PERSON_CIRCUIT_ID)).to.equal(
        secondAddress,
      );

      const firstHash = await addPerson(hre.ethers, deepFamily, signer, null, {
        person: makeTestPerson("Permanent Route One A"),
        proofOverrides: { circuitId: STUB_CIRCUIT_ID },
      });
      const secondHash = await addPerson(hre.ethers, deepFamily, signer, null, {
        person: makeTestPerson("Permanent Route Two A"),
        proofOverrides: { circuitId: SECOND_PERSON_CIRCUIT_ID },
      });

      await expect(
        deepFamily.setCircuitVerifier(PERSON_RELATION, STUB_CIRCUIT_ID, secondAddress),
      ).to.be.revertedWithCustomError(deepFamily, "VerifierRouteAlreadySet");
      await expect(
        deepFamily.setCircuitVerifier(PERSON_RELATION, SECOND_PERSON_CIRCUIT_ID, firstAddress),
      ).to.be.revertedWithCustomError(deepFamily, "VerifierRouteAlreadySet");

      const firstHashAfterRejectedOverwrite = await addPerson(
        hre.ethers,
        deepFamily,
        signer,
        null,
        {
          person: makeTestPerson("Permanent Route One B"),
          proofOverrides: { circuitId: STUB_CIRCUIT_ID },
        },
      );
      const secondHashAfterRejectedOverwrite = await addPerson(
        hre.ethers,
        deepFamily,
        signer,
        null,
        {
          person: makeTestPerson("Permanent Route Two B"),
          proofOverrides: { circuitId: SECOND_PERSON_CIRCUIT_ID },
        },
      );

      for (const personHash of [
        firstHash,
        secondHash,
        firstHashAfterRejectedOverwrite,
        secondHashAfterRejectedOverwrite,
      ]) {
        expect(await deepFamily.personVersionsCount(personHash)).to.equal(1n);
      }
      expect(await deepFamily.verifierRegistry(PERSON_RELATION, STUB_CIRCUIT_ID)).to.equal(
        firstAddress,
      );
      expect(await deepFamily.verifierRegistry(PERSON_RELATION, SECOND_PERSON_CIRCUIT_ID)).to.equal(
        secondAddress,
      );
    });
  });

  describe("fresh-v1 ABI snapshots", () => {
    it("freezes AddVersion structs, personVersionAt and emitted event", async () => {
      const { abi } = await hre.artifacts.readArtifact("DeepFamily");
      const addPersonVersion = abiEntry(abi, "function", "addPersonVersion");
      expect(addPersonVersion.inputs.map(parameterSnapshot)).to.deep.equal([
        tuple("proof", "struct DeepFamily.ProofEnvelope", [
          scalar("circuitId", "uint32"),
          scalar("proofEncodingId", "uint8"),
          scalar("proofData", "bytes"),
        ]),
        tuple("publicSignals", "struct DeepFamily.PersonProofPublicSignals", [
          scalar("identityCommitment", "uint256"),
          scalar("fatherIdentityCommitment", "uint256"),
          scalar("motherIdentityCommitment", "uint256"),
          scalar("submitterAndSelfSuiteId", "uint256"),
        ]),
        scalar("fatherVersionIndex", "uint256"),
        scalar("motherVersionIndex", "uint256"),
      ]);
      expect(addPersonVersion.outputs).to.deep.equal([]);
      expect(addPersonVersion.stateMutability).to.equal("nonpayable");
      expect(addPersonVersion.inputs.map(({ name }) => name)).not.to.include.members([
        "commitment",
        "contentCommitment",
        "versionCommitment",
      ]);

      const personVersionFields = [
        scalar("personHash", "bytes32"),
        scalar("fatherHash", "bytes32"),
        scalar("motherHash", "bytes32"),
        scalar("versionIndex", "uint64"),
        scalar("fatherVersionIndex", "uint64"),
        scalar("motherVersionIndex", "uint64"),
        scalar("endorsementCount", "uint64"),
        scalar("addedBy", "address"),
        scalar("timestamp", "uint96"),
      ];
      const personVersionAt = abiEntry(abi, "function", "personVersionAt");
      expect(personVersionAt.inputs.map(parameterSnapshot)).to.deep.equal([
        scalar("personHash", "bytes32"),
        scalar("arrayIndex", "uint256"),
      ]);
      expect(personVersionAt.outputs.map(parameterSnapshot)).to.deep.equal([
        tuple("", "struct DeepFamilyRecords.PersonVersion", personVersionFields),
      ]);

      const added = abiEntry(abi, "event", "PersonVersionAdded");
      expect(added.anonymous).to.equal(false);
      expect(added.inputs.map(parameterSnapshot)).to.deep.equal([
        eventField("personHash", "bytes32", true),
        eventField("versionIndex", "uint256", true),
        eventField("addedBy", "address", true),
        eventField("timestamp", "uint256", false),
        eventField("fatherHash", "bytes32", false),
        eventField("fatherVersionIndex", "uint256", false),
        eventField("motherHash", "bytes32", false),
        eventField("motherVersionIndex", "uint256", false),
      ]);

      expect(allParameterNames(abi)).not.to.include.members([
        "tag",
        "metadataCID",
        "archiveId",
        "proofSystemId",
      ]);
    });

    it("keeps page metadata last and takes an explicit viewer for every pin query", async () => {
      const { abi } = await hre.artifacts.readArtifact("DeepFamilyReader");
      for (const { name, outputs } of abi.filter((item) => item.type === "function" && item.name.startsWith("list"))) {
        expect(outputs, name).to.have.length(4);
        expect(outputs[0].type, name).to.match(/\[\]$/);
        const [total, more, next] = outputs.slice(-3).map(parameterSnapshot);
        expect(total.name, name).to.be.oneOf(["totalCount", "totalVersions", "totalRecords"]);
        expect(total.type, name).to.equal("uint256");
        expect(more, name).to.deep.equal(scalar("hasMore", "bool"));
        expect(next, name).to.deep.equal(scalar("nextOffset", "uint256"));
      }
      for (const name of ["getVersionDetails", "listVersionEndorsements", "getVersionSummaries", "getVersionDetailsBatch"]) {
        const { inputs } = abiEntry(abi, "function", name);
        expect(parameterSnapshot(inputs.at(-1)), name).to.deep.equal(scalar("viewer", "address"));
      }
    });

    it("exposes one getter per record and leaves pagination to the Reader", async () => {
      const { abi } = await hre.artifacts.readArtifact("DeepFamily");
      const names = new Set(abi.map(({ name }) => name));
      for (const name of [
        "personVersions", "endorsedVersionIndex", "endorsedTokenId", "tokenIdToPerson",
        "tokenIdToVersionIndex", "tokenCumulativeEndorsementCount", "versionToTokenId",
        "versionTokenCount", "versionEndorsementCount", "versionTokensPage", "MAX_QUERY_PAGE_SIZE", "PageSizeExceedsLimit",
      ]) expect(names.has(name), name).to.equal(false);
      expect(abiEntry(abi, "function", "endorsementOf").outputs.map(parameterSnapshot)).to.deep.equal([
        scalar("versionIndex", "uint256"),
        scalar("tokenId", "uint256"),
      ]);
      expect(abiEntry(abi, "function", "tokenRecord").outputs.map(parameterSnapshot)).to.deep.equal([
        scalar("personHash", "bytes32"),
        scalar("versionIndex", "uint256"),
        scalar("cumulativeEndorsementCount", "uint256"),
      ]);
      const tokenAt = abiEntry((await hre.artifacts.readArtifact("DeepFamilyReader")).abi, "function", "versionTokenAt");
      expect(tokenAt.outputs.map(parameterSnapshot)).to.deep.equal([
        scalar("tokenId", "uint256"),
        scalar("tokenOwner", "address"),
        scalar("cumulativeEndorsementCount", "uint256"),
      ]);
      const summary = abiEntry(abi, "function", "versionTokenSummary");
      expect(summary.outputs.map(parameterSnapshot)).to.deep.equal([
        scalar("latestTokenId", "uint256"),
        scalar("tokenCount", "uint256"),
      ]);
    });

    it("freezes the one-way Archive binding and permanent verifier registry ABI", async () => {
      const { abi } = await hre.artifacts.readArtifact("DeepFamily");
      const setArchive = abiEntry(abi, "function", "setArchive");
      expect(setArchive.inputs.map(parameterSnapshot)).to.deep.equal([
        scalar("candidate", "address"),
      ]);
      expect(setArchive.outputs).to.deep.equal([]);
      expect(setArchive.stateMutability).to.equal("nonpayable");

      const getArchive = abiEntry(abi, "function", "archive");
      expect(getArchive.inputs).to.deep.equal([]);
      expect(getArchive.outputs.map(parameterSnapshot)).to.deep.equal([scalar("", "address")]);
      expect(getArchive.stateMutability).to.equal("view");

      const archiveSet = abiEntry(abi, "event", "ArchiveSet");
      expect(archiveSet.inputs.map(parameterSnapshot)).to.deep.equal([
        eventField("archive", "address", true),
      ]);

      const setVerifier = abiEntry(abi, "function", "setCircuitVerifier");
      expect(setVerifier.inputs.map(parameterSnapshot)).to.deep.equal([
        scalar("purpose", "uint8", "enum DeepFamily.ProofPurpose"),
        scalar("circuitId", "uint32"),
        scalar("adapter", "address"),
      ]);
      const verifierSet = abiEntry(abi, "event", "CircuitVerifierSet");
      expect(verifierSet.inputs.map(parameterSnapshot)).to.deep.equal([
        eventField("purpose", "uint8", true),
        eventField("circuitId", "uint32", true),
        eventField("adapter", "address", true),
      ]);
    });

    it("freezes the Archive binding and Reader aggregate return structs", async () => {
      const archiveArtifact = await hre.artifacts.readArtifact("DeepFamilyArchive");
      const deepFamilyGetter = abiEntry(archiveArtifact.abi, "function", "DEEP_FAMILY");
      expect(deepFamilyGetter.inputs).to.deep.equal([]);
      expect(deepFamilyGetter.outputs.map(parameterSnapshot)).to.deep.equal([
        scalar("", "address"),
      ]);
      expect(deepFamilyGetter.stateMutability).to.equal("view");

      const readerArtifact = await hre.artifacts.readArtifact("DeepFamilyReader");
      const details = abiEntry(readerArtifact.abi, "function", "getVersionDetails");
      expect(details.inputs.map(parameterSnapshot)).to.deep.equal([
        scalar("personHash", "bytes32"),
        scalar("versionIndex", "uint256"),
        scalar("viewer", "address"),
      ]);
      expect(details.outputs.map(parameterSnapshot)).to.deep.equal([
        tuple("version", "struct DeepFamilyRecords.PersonVersion", [
          scalar("personHash", "bytes32"),
          scalar("fatherHash", "bytes32"),
          scalar("motherHash", "bytes32"),
          scalar("versionIndex", "uint64"),
          scalar("fatherVersionIndex", "uint64"),
          scalar("motherVersionIndex", "uint64"),
          scalar("endorsementCount", "uint64"),
          scalar("addedBy", "address"),
          scalar("timestamp", "uint96"),
        ]),
        scalar("latestTokenId", "uint256"),
        scalar("tokenCount", "uint256"),
        scalar("pinnedTokenId", "uint256"),
      ]);

      const nftDetails = abiEntry(readerArtifact.abi, "function", "getNFTDetails");
      expect(nftDetails.outputs.map(({ name }) => name)).to.deep.equal([
        "version", "profile", "cumulativeEndorsementCount",
      ]);
      expect(nftDetails.outputs[0]).to.deep.equal(details.outputs[0]);
      expect(nftDetails.outputs[1].internalType).to.equal("struct NFTTypes.NFTProfile");
      expect(nftDetails.outputs.slice(2).map(parameterSnapshot)).to.deep.equal([
        scalar("cumulativeEndorsementCount", "uint256"),
      ]);
    });
  });
});
