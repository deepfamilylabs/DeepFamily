import "../hardhat-test-setup.mjs";
import { expect } from "chai";
import { SNARK_SCALAR_FIELD } from "@deepfamily/protocol-core";
import { SHIELDED_DEPLOYMENT_CIRCUITS } from "../scripts/lib/zkDeploymentCatalog.mjs";
import hre from "hardhat";
import { deployUnifiedVerifierAdapter } from "./helpers/unifiedVerifierAdapter.mjs";

const ACTIONS = ["shield", "fund", "claim", "privateTransfer", "unshield"];
// Mirrors ProofConstants.sol and SHIELDED_POOL_PUBLIC_SIGNAL_COUNTS.
const SIGNAL_COUNTS = [7, 26, 14, 10, 10];
const PROOF = hre.ethers.AbiCoder.defaultAbiCoder().encode(
  ["uint256[2]", "uint256[2][2]", "uint256[2]"],
  [
    [1n, 2n],
    [
      [3n, 4n],
      [5n, 6n],
    ],
    [7n, 8n],
  ],
);

describe("Unified Groth16 verifier adapter", function () {
  async function setup() {
    const person = await hre.ethers.deployContract("StubPersonCommitmentVerifier", [true]);
    const disclosure = await hre.ethers.deployContract("StubMintDisclosureVerifier", [false]);
    const verifiers = { person, disclosure };
    for (const [index, action] of ACTIONS.entries()) {
      const verifier = await hre.ethers.deployContract("ShieldedGroth16VerifierMock");
      await verifier.configure(true, BigInt(index + 1));
      verifiers[action] = verifier;
    }
    return { adapter: await deployUnifiedVerifierAdapter(hre, verifiers), verifiers };
  }

  it("pins all seven purposes to their intended generated verifier", async function () {
    const { adapter, verifiers } = await setup();
    expect(await adapter.verifyProof(0, 1, PROOF, Array(4).fill(0n))).to.equal(true);
    expect(await adapter.verifyProof(1, 1, PROOF, Array(7).fill(0n))).to.equal(false);

    for (const [index, route] of ["person", "disclosure", ...ACTIONS].entries()) {
      expect(await adapter.verifierForPurpose(index)).to.equal(await verifiers[route].getAddress());
    }
    expect(await adapter.personVerifier()).to.equal(await verifiers.person.getAddress());
    expect(await adapter.mintDisclosureVerifier()).to.equal(
      await verifiers.disclosure.getAddress(),
    );
    for (const [index, action] of ACTIONS.entries()) {
      expect(await adapter[`${action}Verifier`]()).to.equal(await verifiers[action].getAddress());
      const signals = Array(SIGNAL_COUNTS[index]).fill(0n);
      signals[signals.length - 1] = BigInt(index + 1);
      expect(await adapter.verifyProof(index + 2, 1, PROOF, signals)).to.equal(true);
      // Every mock expects a distinct final signal, so forwarding to another route fails.
      signals[signals.length - 1] += 1n;
      expect(await adapter.verifyProof(index + 2, 1, PROOF, signals)).to.equal(false);
    }
  });

  it("returns ABI false from each generated verifier on an out-of-field public input", async () => {
    const [a, b, c] = hre.ethers.AbiCoder.defaultAbiCoder()
      .decode(["uint256[2]", "uint256[2][2]", "uint256[2]"], PROOF)
      .toArray(true);
    const cases = [
      ["PersonCommitmentVerifier", 4],
      ["MintDisclosureVerifier", 7],
      ["ShieldedIdentityCounterUpdateVerifier", 6],
      ...Object.values(SHIELDED_DEPLOYMENT_CIRCUITS).map(
        ({ verifierContractName, publicSignals }) => [verifierContractName, publicSignals],
      ),
    ];
    for (const [name, width] of cases) {
      const verifier = await hre.ethers.deployContract(name);
      const signals = Array(width).fill(0n);
      signals[width - 1] = SNARK_SCALAR_FIELD;
      const data = verifier.interface.encodeFunctionData("verifyProof", [a, b, c, signals]);
      const result = await hre.ethers.provider.call({ to: verifier.target, data });
      expect(result, name).to.equal(hre.ethers.ZeroHash);
    }
  });

  it("rejects unsupported purposes, encodings and malformed public inputs", async function () {
    const { adapter } = await setup();
    await expect(adapter.verifierForPurpose(7)).to.be.revertedWithCustomError(
      adapter,
      "UnsupportedPurpose",
    );
    await expect(
      adapter.verifyProof(8, 1, PROOF, Array(12).fill(0n)),
    ).to.be.revertedWithCustomError(adapter, "UnsupportedPurpose");
    await expect(
      adapter.verifyProof(2, 255, PROOF, Array(7).fill(0n)),
    ).to.be.revertedWithCustomError(adapter, "UnsupportedProofEncoding");
    await expect(
      adapter.verifyProof(2, 1, "0x1234", Array(7).fill(0n)),
    ).to.be.revertedWithCustomError(adapter, "MalformedProofData");
    for (const [purpose, wrongLength] of [
      [0, 5],
      [1, 5],
      [2, 8],
      [3, 12],
      [3, 27],
      [4, 12],
      [4, 15],
      [4, 26],
      [5, 30],
      [5, 11],
      [5, 20],
      [5, 12],
      [6, 11],
      [6, 20],
      [6, 12],
    ]) {
      await expect(
        adapter.verifyProof(purpose, 1, PROOF, Array(wrongLength).fill(0n)),
      ).to.be.revertedWithCustomError(adapter, "MalformedProofData");
    }
  });

  it("routes one- and four-input VALUE proofs by public-signal length", async function () {
    const verifiers = {};
    for (const [index, action] of [
      "privateTransfer",
      "unshield",
      "privateTransfer4",
      "unshield4",
    ].entries()) {
      verifiers[action] = await hre.ethers.deployContract("ShieldedGroth16VerifierMock");
      await verifiers[action].configure(true, BigInt(index + 1));
    }
    const adapter = await deployUnifiedVerifierAdapter(hre, verifiers);
    for (const [purpose, single, four, expected] of [
      [5, "privateTransfer", "privateTransfer4", 1n],
      [6, "unshield", "unshield4", 2n],
    ]) {
      expect(await adapter.verifierForPurpose(purpose)).to.equal(
        await verifiers[single].getAddress(),
      );
      expect(await adapter[`${four}Verifier`]()).to.equal(await verifiers[four].getAddress());
      const singleSignals = Array(10).fill(0n);
      singleSignals[9] = expected;
      expect(await adapter.verifyProof(purpose, 1, PROOF, singleSignals)).to.equal(true);
      const fourSignals = Array(16).fill(0n);
      fourSignals[15] = expected + 2n;
      expect(await adapter.verifyProof(purpose, 1, PROOF, fourSignals)).to.equal(true);
      // The chosen verifier must reject a signal accepted only by the other capacity.
      singleSignals[9] = expected + 2n;
      fourSignals[15] = expected;
      expect(await adapter.verifyProof(purpose, 1, PROOF, singleSignals)).to.equal(false);
      expect(await adapter.verifyProof(purpose, 1, PROOF, fourSignals)).to.equal(false);
    }
    const singleOnly = await deployUnifiedVerifierAdapter(hre, {
      privateTransfer: verifiers.privateTransfer,
    });
    await expect(singleOnly.verifyProof(5, 1, PROOF, Array(16).fill(0n)))
      .to.be.revertedWithCustomError(singleOnly, "VerifierNotConfigured")
      .withArgs(5);
    const fourOnly = await deployUnifiedVerifierAdapter(hre, {
      privateTransfer4: verifiers.privateTransfer4,
    });
    const signals = Array(16).fill(0n);
    signals[15] = 3n;
    expect(await fourOnly.verifyProof(5, 1, PROOF, signals)).to.equal(true);
    await expect(fourOnly.verifyProof(5, 1, PROOF, Array(10).fill(0n)))
      .to.be.revertedWithCustomError(fourOnly, "VerifierNotConfigured")
      .withArgs(5);
  });

  it("uses the same Fund verifier for initial and continuation proofs", async function () {
    const fund = await hre.ethers.deployContract("ShieldedGroth16VerifierMock");
    await fund.configure(true, 10n);
    const adapter = await deployUnifiedVerifierAdapter(hre, { fund });
    expect(await adapter.verifierForPurpose(3)).to.equal(await fund.getAddress());
    const signals = Array(26).fill(0n);
    signals[25] = 10n;
    for (const mode of [0n, 1n]) {
      signals[2] = mode;
      expect(await adapter.verifyProof(3, 1, PROOF, signals)).to.equal(true);
    }
    signals[25] = 11n;
    expect(await adapter.verifyProof(3, 1, PROOF, signals)).to.equal(false);
  });

  it("accepts either claim key and falls back to the 64-level verifier", async function () {
    const claim = await hre.ethers.deployContract("ShieldedGroth16VerifierMock");
    const claim32 = await hre.ethers.deployContract("ShieldedGroth16VerifierMock");
    await claim.configure(true, 64n);
    await claim32.configure(true, 32n);
    const adapter = await deployUnifiedVerifierAdapter(hre, { claim, claim32 });
    expect(await adapter.claim32Verifier()).to.equal(await claim32.getAddress());
    const signals = Array(14).fill(0n);
    for (const last of [32n, 64n]) {
      signals[13] = last;
      expect(await adapter.verifyProof(4, 1, PROOF, signals)).to.equal(true);
    }
    signals[13] = 99n;
    expect(await adapter.verifyProof(4, 1, PROOF, signals)).to.equal(false);
    await expect(deployUnifiedVerifierAdapter(hre, { claim32 })).to.be.revertedWithCustomError(
      adapter,
      "InvalidVerifier",
    );
  });

  it("allows isolated disabled routes but rejects their use and codeless verifier addresses", async function () {
    const adapter = await deployUnifiedVerifierAdapter(hre);
    expect(await adapter.verifierForPurpose(4)).to.equal(hre.ethers.ZeroAddress);
    await expect(adapter.verifyProof(4, 1, PROOF, Array(14).fill(0n)))
      .to.be.revertedWithCustomError(adapter, "VerifierNotConfigured")
      .withArgs(4);
    const [, eoa] = await hre.ethers.getSigners();
    await expect(
      hre.ethers.deployContract("Groth16VerifierAdapter", [
        eoa.address,
        hre.ethers.ZeroAddress,
        Array(8).fill(hre.ethers.ZeroAddress),
      ]),
    ).to.be.revertedWithCustomError(adapter, "InvalidVerifier");
    const invalidShieldedRoutes = Array(8).fill(hre.ethers.ZeroAddress);
    invalidShieldedRoutes[4] = eoa.address;
    await expect(
      hre.ethers.deployContract("Groth16VerifierAdapter", [
        hre.ethers.ZeroAddress,
        hre.ethers.ZeroAddress,
        invalidShieldedRoutes,
      ]),
    ).to.be.revertedWithCustomError(adapter, "InvalidVerifier");
  });
});
