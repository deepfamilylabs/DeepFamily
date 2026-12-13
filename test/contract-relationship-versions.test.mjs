import "../hardhat-test-setup.mjs";
import assert from "node:assert/strict";
import { expect } from "chai";
import hre from "hardhat";
import { AbiCoder } from "ethers";
import { deployMockReceiveAuthorization } from "./helpers/shieldedReceiveAuthorization.mjs";
import { deployLineageIndex } from "./helpers/testHelper.mjs";
import { checkVerifierRoute } from "../scripts/lib/verifierRouteProbe.mjs";

const PERSON_RELATION = 0;
const MINT_DISCLOSURE = 1;
const PERSON_CIRCUIT_ID = 101;
const DISCLOSURE_CIRCUIT_ID = 201;
function makeProof(circuitId = PERSON_CIRCUIT_ID, overrides = {}) {
  return {
    circuitId,
    proofEncodingId: 1,
    proofData: AbiCoder.defaultAbiCoder().encode(
      ["uint256[2]", "uint256[2][2]", "uint256[2]"],
      [
        [0, 0],
        [
          [0, 0],
          [0, 0],
        ],
        [0, 0],
      ],
    ),
    ...overrides,
  };
}

function makePublicSignals(signerAddress, overrides = {}) {
  const suiteId = BigInt(overrides.suiteId ?? 1);
  return {
    identityCommitment: overrides.identityCommitment ?? 123456n,
    fatherIdentityCommitment: overrides.fatherIdentityCommitment ?? 0n,
    motherIdentityCommitment: overrides.motherIdentityCommitment ?? 0n,
    submitterAndSelfSuiteId:
      overrides.submitterAndSelfSuiteId ?? BigInt(signerAddress) | (suiteId << 160n),
  };
}

function personHashOf(identityCommitment) {
  return hre.ethers.keccak256(hre.ethers.zeroPadValue(hre.ethers.toBeHex(identityCommitment), 32));
}

async function deployAdapter({ personShouldVerify = true, disclosureShouldVerify = true } = {}) {
  const PersonStub = await hre.ethers.getContractFactory(
    "contracts/test/StubPersonCommitmentVerifier.sol:StubPersonCommitmentVerifier",
  );
  const personVerifier = await PersonStub.deploy(personShouldVerify);
  await personVerifier.waitForDeployment();

  const DisclosureStub = await hre.ethers.getContractFactory(
    "contracts/test/StubMintDisclosureVerifier.sol:StubMintDisclosureVerifier",
  );
  const disclosureVerifier = await DisclosureStub.deploy(disclosureShouldVerify);
  await disclosureVerifier.waitForDeployment();

  const Adapter = await hre.ethers.getContractFactory("Groth16VerifierAdapter");
  const adapter = await Adapter.deploy(
    await personVerifier.getAddress(),
    await disclosureVerifier.getAddress(),
    Array(8).fill(hre.ethers.ZeroAddress),
  );
  await adapter.waitForDeployment();
  return { adapter, personVerifier, disclosureVerifier };
}

async function deployCore({
  configureArchive = true,
  configureLineageIndex = true,
  registerRoutes = true,
  archiveFactory,
} = {}) {
  const [owner] = await hre.ethers.getSigners();
  const Token = await hre.ethers.getContractFactory("DeepFamilyToken");
  const token = await Token.deploy();
  await token.waitForDeployment();

  const Poseidon = await hre.ethers.getContractFactory("PoseidonT5");
  const poseidon = await Poseidon.deploy();
  await poseidon.waitForDeployment();
  const NFTProfileLib = await hre.ethers.getContractFactory("NFTProfileLib");
  const nftProfileLib = await NFTProfileLib.deploy();
  await nftProfileLib.waitForDeployment();
  const renderer = await hre.ethers.deployContract("NFTArtworkRenderer");

  const DeepFamily = await hre.ethers.getContractFactory("DeepFamily", {
    libraries: {
      PoseidonT5: await poseidon.getAddress(),
      NFTProfileLib: await nftProfileLib.getAddress(),
    },
  });
  const implementation = await DeepFamily.deploy();
  await implementation.waitForDeployment();
  const initData = DeepFamily.interface.encodeFunctionData("initialize", [
    await token.getAddress(),
    await owner.getAddress(),
    await renderer.getAddress(),
  ]);
  const Proxy = await hre.ethers.getContractFactory("UUPSProxy");
  const proxy = await Proxy.deploy(await implementation.getAddress(), initData);
  await proxy.waitForDeployment();
  const deepFamily = DeepFamily.attach(await proxy.getAddress());

  let archive;
  if (configureArchive) {
    if (archiveFactory) {
      archive = await archiveFactory(await proxy.getAddress());
    } else {
      const Archive = await hre.ethers.getContractFactory("DeepFamilyArchive");
      archive = await Archive.deploy(await proxy.getAddress());
      await archive.waitForDeployment();
    }
    await deepFamily.setArchive(await archive.getAddress());
  }

  let lineageIndex;
  if (configureLineageIndex) {
    lineageIndex = await deployLineageIndex(
      hre.ethers,
      await proxy.getAddress(),
      await poseidon.getAddress(),
    );
    await deepFamily.setLineageIndex(await lineageIndex.getAddress());
  }

  let adapter;
  if (registerRoutes) {
    ({ adapter } = await deployAdapter());
    await deepFamily.setCircuitVerifier(
      PERSON_RELATION,
      PERSON_CIRCUIT_ID,
      await adapter.getAddress(),
    );
    await deepFamily.setCircuitVerifier(
      MINT_DISCLOSURE,
      DISCLOSURE_CIRCUIT_ID,
      await adapter.getAddress(),
    );
  }

  return {
    owner,
    token,
    poseidon,
    nftProfileLib,
    implementation,
    proxy,
    deepFamily,
    archive,
    lineageIndex,
    adapter,
  };
}

describe("DeepFamily relationship versions", function () {
  this.timeout(120_000);

  describe("public Story archive binding", () => {
    it("requires one correctly reverse-bound archive and only permits proxy configuration", async () => {
      const { deepFamily, implementation, proxy } = await deployCore({
        configureArchive: false,
        registerRoutes: false,
      });
      const [, nonOwner, eoa] = await hre.ethers.getSigners();
      const Archive = await hre.ethers.getContractFactory("DeepFamilyArchive");
      const archive = await Archive.deploy(await proxy.getAddress());
      await archive.waitForDeployment();

      await expect(
        implementation.setArchive(await archive.getAddress()),
      ).to.be.revertedWithCustomError(implementation, "UUPSUnauthorizedCallContext");
      await expect(
        deepFamily.connect(nonOwner).setArchive(await archive.getAddress()),
      ).to.be.revertedWithCustomError(deepFamily, "OwnableUnauthorizedAccount");
      await expect(deepFamily.setArchive(hre.ethers.ZeroAddress)).to.be.revertedWithCustomError(
        deepFamily,
        "InvalidArchive",
      );
      await expect(deepFamily.setArchive(await eoa.getAddress())).to.be.revertedWithCustomError(
        deepFamily,
        "InvalidArchive",
      );

      const wrongArchive = await Archive.deploy(await implementation.getAddress());
      await wrongArchive.waitForDeployment();
      await expect(
        deepFamily.setArchive(await wrongArchive.getAddress()),
      ).to.be.revertedWithCustomError(deepFamily, "InvalidArchive");

      await expect(deepFamily.setArchive(await archive.getAddress()))
        .to.emit(deepFamily, "ArchiveSet")
        .withArgs(await archive.getAddress());
      expect(await deepFamily.archive()).to.equal(await archive.getAddress());

      await expect(deepFamily.setArchive(hre.ethers.ZeroAddress)).to.be.revertedWithCustomError(
        deepFamily,
        "ArchiveAlreadySet",
      );
      await expect(
        deepFamily.setArchive(await wrongArchive.getAddress()),
      ).to.be.revertedWithCustomError(deepFamily, "ArchiveAlreadySet");
    });

    it("rejects a wrong protocol kind and invalid ERC-165 claims before binding", async () => {
      const { deepFamily, proxy } = await deployCore({
        configureArchive: false,
        registerRoutes: false,
      });
      const Mock = await hre.ethers.getContractFactory("ArchiveBindingMock");
      const kind = hre.ethers.id("deepfamily.archive.v1");
      for (const [candidateKind, capabilities] of [
        [hre.ethers.id("other.archive"), 1],
        [kind, 0],
        [kind, 2],
      ]) {
        const candidate = await Mock.deploy(await proxy.getAddress(), candidateKind, capabilities);
        await expect(
          deepFamily.setArchive(await candidate.getAddress()),
        ).to.be.revertedWithCustomError(deepFamily, "InvalidArchive");
        expect(await deepFamily.archive()).to.equal(hre.ethers.ZeroAddress);
      }
    });

    it("rejects a private letter archive bound to the same proxy", async () => {
      const { deepFamily, proxy } = await deployCore({
        configureArchive: false,
        registerRoutes: false,
      });
      const { constructorArgs } = await deployMockReceiveAuthorization(hre);
      const factory = await hre.ethers.deployContract("PrivateLetterPoolFactoryMock", [constructorArgs[0]]);
      const letters = await hre.ethers.deployContract("PrivateLetterArchive", [
        await proxy.getAddress(),
        ...constructorArgs,
        await factory.getAddress(),
      ]);
      await expect(deepFamily.setArchive(await letters.getAddress()))
        .to.be.revertedWithCustomError(deepFamily, "InvalidArchive");
    });

    it("registers a relationship before binding the Story archive", async () => {
      const { deepFamily, owner } = await deployCore({ configureArchive: false });
      const signals = makePublicSignals(owner.address);
      await expect(deepFamily.addPersonVersion(makeProof(), signals, 0, 0))
        .to.emit(deepFamily, "PersonVersionAdded");
      expect(await deepFamily.personVersionsCount(personHashOf(signals.identityCommitment))).to.equal(1n);
    });
  });

  describe("relationship proof routing", () => {
    it("rejects zero and oversized packed suites", async () => {
      const { deepFamily, owner } = await deployCore();
      for (const packed of [BigInt(owner.address), BigInt(owner.address) | (1n << 192n)]) {
        const signals = makePublicSignals(owner.address, { submitterAndSelfSuiteId: packed });
        await expect(deepFamily.addPersonVersion(makeProof(), signals, 0, 0))
          .to.be.revertedWithCustomError(deepFamily, "InvalidIdentitySuite");
      }
    });

    it("leaves the circuit ID available when the candidate disables its requested purpose", async () => {
      const { deepFamily } = await deployCore({ registerRoutes: false });
      const { adapter, disclosureVerifier } = await deployAdapter();
      const disabled = await hre.ethers.deployContract("Groth16VerifierAdapter", [
        hre.ethers.ZeroAddress,
        await disclosureVerifier.getAddress(),
        Array(8).fill(hre.ethers.ZeroAddress),
      ]);
      await expect(
        deepFamily.setCircuitVerifier(PERSON_RELATION, 55, await disabled.getAddress()),
      ).to.be.revertedWithCustomError(deepFamily, "InvalidVerifierAddress");
      expect(await deepFamily.verifierRegistry(PERSON_RELATION, 55)).to.equal(
        hre.ethers.ZeroAddress,
      );
      await deepFamily.setCircuitVerifier(PERSON_RELATION, 55, await adapter.getAddress());
      expect(await deepFamily.verifierRegistry(PERSON_RELATION, 55)).to.equal(
        await adapter.getAddress(),
      );
    });

    it("stops the governance preflight when an enabled route rejects the reference proof", async () => {
      const { adapter } = await deployAdapter({ personShouldVerify: false });
      expect(await adapter.supportsPurpose(PERSON_RELATION)).to.equal(true);
      await assert.rejects(
        checkVerifierRoute(adapter, PERSON_RELATION, 55),
        /Verifier rejected the reference proof for purpose 0, circuit 55/,
      );
    });

    it("uses immutable purpose+circuit routes and never replaces an existing route", async () => {
      const { deepFamily, owner } = await deployCore({ registerRoutes: false });
      const { adapter } = await deployAdapter();
      const address = await adapter.getAddress();

      await expect(
        deepFamily.setCircuitVerifier(PERSON_RELATION, 0, address),
      ).to.be.revertedWithCustomError(deepFamily, "InvalidCircuitId");
      await expect(
        deepFamily.setCircuitVerifier(PERSON_RELATION, 1, hre.ethers.ZeroAddress),
      ).to.be.revertedWithCustomError(deepFamily, "InvalidVerifierAddress");
      await deepFamily.setCircuitVerifier(MINT_DISCLOSURE, 55, address);
      await deepFamily.setCircuitVerifier(PERSON_RELATION, 55, address);
      expect(await deepFamily.verifierRegistry(PERSON_RELATION, 55)).to.equal(address);
      expect(await deepFamily.verifierRegistry(MINT_DISCLOSURE, 55)).to.equal(address);
      await expect(
        deepFamily.setCircuitVerifier(PERSON_RELATION, 55, address),
      ).to.be.revertedWithCustomError(deepFamily, "VerifierRouteAlreadySet");

      const signals = makePublicSignals(await owner.getAddress());
      await expect(
        deepFamily.addPersonVersion(makeProof(999), signals, 0, 0),
      ).to.be.revertedWithCustomError(deepFamily, "VerifierRouteNotSet");
      await expect(
        deepFamily.addPersonVersion(makeProof(0), signals, 0, 0),
      ).to.be.revertedWithCustomError(deepFamily, "InvalidCircuitId");
    });

    it("Reader freezes proxy/archive bindings and reads versions with one-based indices", async () => {
      const { deepFamily, proxy, archive, owner } = await deployCore();
      const Reader = await hre.ethers.getContractFactory("DeepFamilyReader");
      const reader = await Reader.deploy(await proxy.getAddress());
      await reader.waitForDeployment();
      expect(await reader.DEEP_FAMILY()).to.equal(await proxy.getAddress());
      expect(await reader.ARCHIVE()).to.equal(await archive.getAddress());

      const signerAddress = await owner.getAddress();
      const personHash = personHashOf(123456n);
      await deepFamily.addPersonVersion(makeProof(), makePublicSignals(signerAddress), 0, 0);
      await deepFamily.addPersonVersion(
        makeProof(),
        makePublicSignals(signerAddress, { fatherIdentityCommitment: 123n }),
        0,
        0,
      );
      expect(await deepFamily.versionTokenSummary(personHash, 1)).to.deep.equal([0n, 0n]);
      expect(await deepFamily.tokenRecord(1)).to.deep.equal([hre.ethers.ZeroHash, 0n, 0n]);
      const first = await reader.getVersionDetails(personHash, 1);
      const second = await reader.getVersionDetails(personHash, 2);
      expect(first.version.versionIndex).to.equal(1n);
      expect(first.version.fatherHash).to.equal(hre.ethers.ZeroHash);
      expect(second.version.versionIndex).to.equal(2n);
      expect(second.version.fatherHash).to.equal(personHashOf(123n));
      await expect(reader.getVersionDetails(personHash, 0)).to.be.revertedWithCustomError(
        reader,
        "InvalidVersionIndex",
      );
    });

    it("Reader rejects an unset Archive during construction", async () => {
      const { proxy } = await deployCore({ configureArchive: false, registerRoutes: false });
      const Reader = await hre.ethers.getContractFactory("DeepFamilyReader");
      await expect(Reader.deploy(await proxy.getAddress())).to.be.revertedWithCustomError(
        Reader,
        "InvalidArchiveAddress",
      );
    });
  });
});
