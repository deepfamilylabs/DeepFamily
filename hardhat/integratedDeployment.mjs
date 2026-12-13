import fs from "node:fs/promises";
import { executeChainTransaction, instrumentChainContract, readConfirmedDetails, normalizeChainError } from "@deepfamily/chain-client";
import path from "node:path";
import {
  INTEGRATED_DEPLOYMENT_RECORDS,
  RELEASE_ARTIFACT_NAMES,
  SHIELDED_DEPLOYMENT_CIRCUITS,
  SHIELDED_ACTIONS,
  RECEIVE_DEPLOYMENT_CONTRACTS,
  receiveDeploymentConstructorArgs, receiveDeploymentLibraries,
  integratedDeploymentContract,
} from "../scripts/lib/zkDeploymentCatalog.mjs";
import { assertImplementationMatchesArtifact } from "../tasks/lib/timelockUpgrade.mjs";
import { checkShieldedReleaseEvidence } from "../scripts/zk-shielded-release-check.mjs";
import { verifyAllProductionCeremonies } from "../scripts/zk-ceremony-verify.mjs";
import { resolveProductionPtauPath } from "../scripts/lib/productionPtau.mjs";
import { inspectZkReleaseArtifacts } from "../scripts/lib/zkArtifactTrust.mjs";
import { readProductionBuildInfoState } from "../scripts/lib/releaseEvidence.mjs";
import { checkVerifierRoute } from "../scripts/lib/verifierRouteProbe.mjs";
import { assertTransientStorageSupport } from "../scripts/lib/hardhatConfig.mjs";
import {
  assertGovernanceMultisigWithProfile,
  isLocalDevelopmentConnection,
} from "../scripts/lib/governanceSafety.mjs";
import {
  assertProductionTimelockDelay,
  isProductionTimelockNetwork,
} from "../scripts/lib/timelockDeployment.mjs";

const PERSON_RELATION_CIRCUIT_ID = 1;
const MINT_DISCLOSURE_CIRCUIT_ID = 1;
const PROOF_PURPOSE_PERSON_RELATION = 0;
const PROOF_PURPOSE_MINT_DISCLOSURE = 1;
const POSEIDON_LIBRARIES = Object.freeze(["PoseidonT3", "PoseidonT4", "PoseidonT5", "PoseidonT6"]);

const resolveConnection = async (hreOrConnection) => {
  if (hreOrConnection?.ethers?.getSigners) {
    return hreOrConnection;
  }

  if (hreOrConnection?.network?.create) {
    return hreOrConnection.network.create();
  }

  throw new Error("Expected a Hardhat 3 connection or an hre with network.create()");
};

const getNetworkDeploymentsDir = (connection, deploymentDirectory) => {
  if (deploymentDirectory !== undefined) {
    if (typeof deploymentDirectory !== "string" || deploymentDirectory.trim() === "") {
      throw new Error("deploymentDirectory must be a non-empty path when provided");
    }
    return path.resolve(deploymentDirectory);
  }
  const networkName =
    connection.networkName ||
    connection.network?.name ||
    connection.network?.networkName ||
    "unknown";
  return path.join(process.cwd(), "deployments", networkName);
};

// In-process simulated networks (Hardhat's edr-simulated) start from a clean state on
// every run, so previously written deployment files won't correspond to on-chain code.
// Persistent networks (http: localhost/testnet/mainnet) hold real, reusable deployments.
const isEphemeralNetwork = (connection) => connection?.networkConfig?.type === "edr-simulated";

// Local development networks: in-process simulation and the explicitly named localhost dev node.
// These are dev fixtures, so they keep ownership on the deployer for owner-only test/dev flows.
// A remote HTTP endpoint is never trusted merely because it reports a familiar development chain ID.
const isLocalDevNetwork = (connection) => isLocalDevelopmentConnection(connection);

const readJson = async (filePath) => {
  const raw = await fs.readFile(filePath, "utf8");
  return JSON.parse(raw);
};

const sameAddress = (a, b) => String(a || "").toLowerCase() === String(b || "").toLowerCase();

const safeReadDeployment = async (connection, contractName) => {
  try {
    const dir = getNetworkDeploymentsDir(connection);
    const filePath = path.join(dir, `${contractName}.json`);
    const deployment = await readJson(filePath);
    if (deployment?.address && typeof deployment.address === "string") return deployment;
    return null;
  } catch {
    return null;
  }
};

const assertDeploymentCode = async (ethers, deployments) => {
  for (const [contractName, deployment] of deployments) {
    const code = await ethers.provider.getCode(deployment.address);
    if (code === "0x") {
      throw new Error(
        `Deployment ${contractName} at ${deployment.address} has no code on this network`,
      );
    }
  }
};

// ERC-1967 implementation slot: bytes32(uint256(keccak256('eip1967.proxy.implementation')) - 1)
const ERC1967_IMPLEMENTATION_SLOT =
  "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";

// Confirm a recorded deployment is genuinely an ERC-1967 proxy whose implementation slot points
// at deployed code. A non-proxy deployment would satisfy the plain code/wiring checks, so
// reusing it would silently leave the system non-upgradeable and skip the governance handover.
// On persistent networks we refuse anything that is not a real proxy instead of failing later
// when an upgrade or recovery is actually needed.
// The recorded `implementationAddress` is metadata captured at first deploy and may legitimately
// diverge after a UUPS upgrade — especially multisig-executed ones that never touch the local
// deployment file — so we don't compare it; the slot itself is the source of truth.
const assertErc1967Proxy = async (ethers, contractName, deployment) => {
  const { address } = deployment;
  const raw = await ethers.provider.getStorage(address, ERC1967_IMPLEMENTATION_SLOT);
  const implAddress = ethers.getAddress(ethers.dataSlice(raw, 12));
  if (implAddress === ethers.ZeroAddress) {
    throw new Error(
      `Deployment ${contractName} at ${address} is not an ERC-1967 proxy ` +
        "(empty implementation slot); refusing to reuse a non-upgradeable deployment",
    );
  }
  const implCode = await ethers.provider.getCode(implAddress);
  if (implCode === "0x") {
    throw new Error(
      `Deployment ${contractName} at ${address} points at implementation ${implAddress} ` +
        "which has no code on this network",
    );
  }
  return implAddress;
};

// A deployment file is an address book, not proof that those addresses run the code from the
// current checkout. When current Hardhat artifacts are available (deploy/seed/check-root paths),
// compare every protocol module that affects identity/proof semantics before reusing it. Local
// development can then redeploy a coherent module set; live networks must use the explicit upgrade
// workflow instead of silently pairing new clients/ABIs with old bytecode.
const assertCurrentArtifactSet = async ({
  connection,
  ethers,
  artifacts,
  deepFamilyImplementation,
  deployments,
}) => {
  const hreLike = { artifacts };
  const checks = [
    {
      contractName: "DeepFamily",
      implementation: deepFamilyImplementation,
      spec: { needsLibraries: true },
    },
    ...deployments.map(({ contractName, deployment, spec }) => ({
      contractName,
      implementation: deployment.address,
      spec: spec ?? {
        needsLibraries: false,
        librarySelfAddress: POSEIDON_LIBRARIES.includes(contractName),
      },
    })),
  ];

  for (const check of checks) {
    await assertImplementationMatchesArtifact({
      connection,
      ethers,
      hre: hreLike,
      ...check,
    });
  }
};

const writeDeployment = async (
  connection,
  contractName,
  address,
  abi,
  extra = {},
  deploymentDirectory,
) => {
  const dir = getNetworkDeploymentsDir(connection, deploymentDirectory);
  await fs.mkdir(dir, { recursive: true });
  const filePath = path.join(dir, `${contractName}.json`);
  const temporaryPath = `${filePath}.${process.pid}.tmp`;
  const payload = { address, ...extra, abi };
  await fs.writeFile(temporaryPath, `${JSON.stringify(payload, null, 2)}\n`, { mode: 0o600 });
  await fs.rename(temporaryPath, filePath);
};

// Validate that the configured protocol-owner address is the production GovernanceTimelock.
// `_authorizeUpgrade` is `onlyOwner`, so anything we hand the owner role can replace the proxy
// implementation. Requiring the exact GovernanceTimelock runtime blocks both EOA owners and
// contracts that merely imitate `getMinDelay()`; reading the delay then confirms that the genuine
// timelock was configured with a real governance window. A multisig should hold the timelock's
// proposer/canceller/executor roles rather than own the protocol directly, so live deployments
// intentionally have no non-timelock bypass.
export const assertGovernanceOwnerInvariants = async ({
  connection,
  ethers,
  artifacts,
  address,
  governanceMultisig = process.env.GOVERNANCE_SAFE_ADDRESS,
  governanceMultisigProfile = process.env.GOVERNANCE_SAFE_PROFILE,
  enforceProductionDeploymentDelay = false,
}) => {
  if (!artifacts?.readArtifact) {
    throw new Error(
      "Validating GOVERNANCE_TIMELOCK_ADDRESS on a live network requires current Hardhat " +
        "artifacts so " +
        "the GovernanceTimelock runtime bytecode can be verified",
    );
  }
  const code = await ethers.provider.getCode(address);
  if (code === "0x") {
    throw new Error(
      `GovernanceTimelock ${address} has no code on this network; refusing to grant UUPS ` +
        `upgrade authority to an EOA. Configure GOVERNANCE_TIMELOCK_ADDRESS to a deployed ` +
        `GovernanceTimelock before deploying.`,
    );
  }
  let timelock;
  let minDelay;
  try {
    await assertImplementationMatchesArtifact({
      connection,
      ethers,
      hre: { artifacts },
      contractName: "GovernanceTimelock",
      implementation: address,
      spec: { needsLibraries: false },
    });
    timelock = instrumentChainContract(await ethers.getContractAt("GovernanceTimelock", address));
    minDelay = await timelock.getMinDelay();
    if (minDelay <= 0n) {
      throw new Error(
        `GovernanceTimelock ${address} has minDelay=${minDelay}; ` +
          `a non-zero delay is required so upgrades pass through the intended governance window.`,
      );
    }
  } catch (error) {
    throw new Error(
      `GOVERNANCE_TIMELOCK_ADDRESS ${address} does not behave like a TimelockController ` +
        `with a non-zero delay (${error.message}). Configure the multisig as the timelock's ` +
        `proposer/canceller/executor instead of making it the protocol owner directly.`,
    );
  }

  if (enforceProductionDeploymentDelay) {
    await assertProductionTimelockDelay({
      connection,
      provider: ethers.provider,
      minDelay,
      label: `GovernanceTimelock ${address} minDelay`,
    });
  }

  const configuredMultisig = governanceMultisig;
  const hasConfiguredMultisig =
    Boolean(configuredMultisig) &&
    ethers.isAddress(configuredMultisig) &&
    configuredMultisig !== ethers.ZeroAddress;
  if (!hasConfiguredMultisig) {
    throw new Error(
      `GOVERNANCE_SAFE_ADDRESS must be set to a valid nonzero Safe Proxy address before using ` +
        `GovernanceTimelock ${address} on a live network (got ${configuredMultisig ?? "unset"})`,
    );
  }

  const multisig = ethers.getAddress(configuredMultisig);
  const multisigPolicy = await assertGovernanceMultisigWithProfile({
    ethers,
    provider: ethers.provider,
    address: multisig,
    label: "GOVERNANCE_SAFE_ADDRESS",
    profile: governanceMultisigProfile,
  });

  const roleEntries = [
    ["PROPOSER_ROLE", await timelock.PROPOSER_ROLE()],
    ["CANCELLER_ROLE", await timelock.CANCELLER_ROLE()],
    ["EXECUTOR_ROLE", await timelock.EXECUTOR_ROLE()],
  ];
  const roleGrants = await Promise.all(
    roleEntries.map(([, role]) => timelock.hasRole(role, multisig)),
  );
  const missingRoles = roleEntries.filter((_, index) => !roleGrants[index]).map(([name]) => name);
  if (missingRoles.length > 0) {
    throw new Error(
      `GOVERNANCE_SAFE_ADDRESS ${multisig} is missing ${missingRoles.join(", ")} on ` +
        `GovernanceTimelock ${address}; all proposer/canceller/executor roles must be assigned ` +
        `to the multisig`,
    );
  }

  const defaultAdminRole = await timelock.DEFAULT_ADMIN_ROLE();
  const exactRoleEntries = [
    ["DEFAULT_ADMIN_ROLE", defaultAdminRole, address],
    ...roleEntries.map(([name, role]) => [name, role, multisig]),
  ];
  const invalidMembership = [];
  for (const [name, role, expectedMember] of exactRoleEntries) {
    const count = await timelock.getRoleMemberCount(role);
    const member = count === 1n ? await timelock.getRoleMember(role, 0) : null;
    if (count !== 1n || !member || ethers.getAddress(member) !== expectedMember) {
      invalidMembership.push(
        `${name} expected sole member ${expectedMember}, got count=${count}` +
          (member ? ` member=${member}` : ""),
      );
    }
  }
  if (invalidMembership.length > 0) {
    throw new Error(
      `GovernanceTimelock ${address} has unsafe role membership: ` + invalidMembership.join("; "),
    );
  }

  console.log(
    `governance-timelock: ${address} minDelay=${minDelay}s; ` +
      `Safe=${multisig} threshold=${multisigPolicy.threshold} roles exclusive OK`,
  );
};

// On live networks, refuse to reuse a deployment whose administrative ownership is not the
// intended GovernanceTimelock. Without this, an existing JSON pointing at contracts that still
// belong to a deployer EOA would silently be accepted and downstream tasks would proceed as if
// the system were under timelock/multisig control. Local dev networks intentionally keep
// deployer-as-owner and are exempt.
const assertExistingGovernanceOwner = async (connection, ethers, artifacts, contracts) => {
  if (isLocalDevNetwork(connection)) return;
  const governanceOwner = process.env.GOVERNANCE_TIMELOCK_ADDRESS;
  const hasGovernanceOwner =
    Boolean(governanceOwner) &&
    ethers.isAddress(governanceOwner) &&
    governanceOwner !== ethers.ZeroAddress;
  if (!hasGovernanceOwner) {
    throw new Error(
      `Reusing an existing deployment on a live network requires GOVERNANCE_TIMELOCK_ADDRESS ` +
        `to be set so ` +
        `upgrade authority can be verified (got ${governanceOwner ?? "unset"}).`,
    );
  }
  const expected = ethers.getAddress(governanceOwner);
  for (const { contractName, contract } of contracts) {
    const actual = ethers.getAddress(await contract.owner());
    if (actual !== expected) {
      throw new Error(
        `Deployment ${contractName} owner=${actual} does not match ` +
          `GOVERNANCE_TIMELOCK_ADDRESS=${expected}; refusing to reuse a deployment whose ` +
          `ownership is not assigned to the intended GovernanceTimelock.`,
      );
    }
  }
  await assertGovernanceOwnerInvariants({
    connection,
    ethers,
    artifacts,
    address: expected,
  });
};

// Refresh deployment JSON metadata for a contract we just validated and reused. ABIs may have
// changed since the original deploy (e.g., after a release/recompile) and proxy implementations
// may have moved (e.g., after a multisig-driven upgrade), so writing back the live ABI and the
// current ERC-1967 implementation slot keeps the on-disk metadata aligned with what callers will
// see at runtime.
const refreshExistingDeployment = async (
  connection,
  artifacts,
  ethers,
  { contractName, deploymentName = contractName, contract, isProxy = false, extra = {} },
) => {
  const artifact = await artifacts.readArtifact(contractName);
  const address = await contract.getAddress();
  const refreshedExtra = { ...extra };
  if (isProxy) {
    const raw = await ethers.provider.getStorage(address, ERC1967_IMPLEMENTATION_SLOT);
    refreshedExtra.implementationAddress = ethers.getAddress(ethers.dataSlice(raw, 12));
  }
  const existing = await safeReadDeployment(connection, deploymentName);
  await writeDeployment(connection, deploymentName, address, artifact.abi, {
    ...existing,
    ...refreshedExtra,
    address,
  });
};

const assertExistingIntegratedWiring = async ({
  ethers,
  deepFamily,
  token,
  archive,
  deepFamilyReader,
  expectedGroth16Adapter,
}) => {
  const deepFamilyAddress = await deepFamily.getAddress();
  const tokenAddress = await token.getAddress();
  const archiveAddress = await archive.getAddress();

  const readerMain = await deepFamilyReader.DEEP_FAMILY();
  if (!sameAddress(readerMain, deepFamilyAddress)) {
    throw new Error(
      `Deployment wiring mismatch: reader.DEEP_FAMILY=${readerMain}, expected ${deepFamilyAddress}`,
    );
  }

  const [configuredArchive, archiveMain, readerArchive] = await Promise.all([
    deepFamily.archive(),
    archive.DEEP_FAMILY(),
    deepFamilyReader.ARCHIVE(),
  ]);
  if (
    !sameAddress(configuredArchive, archiveAddress) ||
    !sameAddress(archiveMain, deepFamilyAddress) ||
    !sameAddress(readerArchive, archiveAddress)
  ) {
    throw new Error(
      `Deployment wiring mismatch: DeepFamily archive=${configuredArchive}, ` +
        `archive.DEEP_FAMILY=${archiveMain}, reader archive=${readerArchive}; expected ` +
        `${archiveAddress}/${deepFamilyAddress}/${archiveAddress}`,
    );
  }

  const tokenMain = await token.deepFamilyContract();
  if (!sameAddress(tokenMain, deepFamilyAddress)) {
    throw new Error(
      `Deployment wiring mismatch: token.deepFamilyContract=${tokenMain}, ` +
        `expected ${deepFamilyAddress}`,
    );
  }

  const mainToken = await deepFamily.DEEP_FAMILY_TOKEN_CONTRACT();
  if (!sameAddress(mainToken, tokenAddress)) {
    throw new Error(
      `Deployment wiring mismatch: DeepFamily.DEEP_FAMILY_TOKEN_CONTRACT=${mainToken}, ` +
        `expected ${tokenAddress}`,
    );
  }

  const tokenOwner = await token.owner();
  if (!sameAddress(tokenOwner, ethers.ZeroAddress)) {
    throw new Error(
      `Deployment lifecycle mismatch: DeepFamilyToken owner=${tokenOwner}, expected ` +
        `${ethers.ZeroAddress} after its one-time binding`,
    );
  }

  const personVerifier = await deepFamily.verifierRegistry(
    PROOF_PURPOSE_PERSON_RELATION,
    PERSON_RELATION_CIRCUIT_ID,
  );
  const disclosureVerifier = await deepFamily.verifierRegistry(
    PROOF_PURPOSE_MINT_DISCLOSURE,
    MINT_DISCLOSURE_CIRCUIT_ID,
  );
  if (personVerifier === ethers.ZeroAddress || disclosureVerifier === ethers.ZeroAddress) {
    throw new Error("Deployment wiring mismatch: Groth16 verifier routes are not registered");
  }
  if (expectedGroth16Adapter?.address) {
    if (
      !sameAddress(personVerifier, expectedGroth16Adapter.address) ||
      !sameAddress(disclosureVerifier, expectedGroth16Adapter.address)
    ) {
      throw new Error(
        `Deployment wiring mismatch: verifier routes are ${personVerifier}/${disclosureVerifier}, ` +
          `expected ${expectedGroth16Adapter.address}`,
      );
    }
  }
};

const assertExistingLineageWiring = async ({ deepFamily, lineageIndex }) => {
  const deepFamilyAddress = await deepFamily.getAddress();
  const lineageIndexAddress = await lineageIndex.getAddress();
  const [configuredIndex, indexMain] = await Promise.all([
    deepFamily.lineageIndex(),
    lineageIndex.DEEP_FAMILY(),
  ]);
  if (
    !sameAddress(configuredIndex, lineageIndexAddress) ||
    !sameAddress(indexMain, deepFamilyAddress)
  ) {
    throw new Error(
      `Deployment wiring mismatch: DeepFamily lineageIndex=${configuredIndex}, ` +
        `index.DEEP_FAMILY=${indexMain}`,
    );
  }
};

export const assertIntegratedShieldedWiring = async (deployed) => {
  const {
    token,
    lineageIndex,
    shieldedErc20Pool,
    shieldedNativePool,
    shieldedPoolFactory,
    identityAuthorizationState,
    identityCounterVerifierAdapter,
    identityCounterUpdateVerifier,
    receivePresentationVerifier,
    fundReceivePresentationVerifier,
    receivePresentationVerifierRouter,
    privateLetterArchive,
    groth16VerifierAdapter: adapter,
  } = deployed;
  const [tokenAddress, lineageAddress, adapterAddress, nativeAddress, deepPoolAddress] =
    await Promise.all([
      token.getAddress(),
      lineageIndex.getAddress(),
      adapter.getAddress(),
      shieldedNativePool.getAddress(),
      shieldedErc20Pool.getAddress(),
    ]);
  const stateAddress = await identityAuthorizationState.getAddress();
  const receiveRouterAddress = await receivePresentationVerifierRouter.getAddress();
  for (const [pool, kind, label] of [
    [shieldedErc20Pool, 0n, "ERC20 pool"],
    [shieldedNativePool, 1n, "native pool"],
  ]) {
    for (const [value, expected, field] of [
      [await pool.LINEAGE_INDEX(), lineageAddress, "lineage index"],
      [await pool.VERIFIER(), adapterAddress, "verifier adapter"],
      [await pool.AUTHORIZATION_STATE(), stateAddress, "identity authorization state"],
      [await pool.RECEIVE_VERIFIER(), receiveRouterAddress, "receive verifier"],
    ]) {
      if (!sameAddress(value, expected))
        throw new Error(`Integrated deployment ${label} ${field} binding mismatch`);
    }
    if (BigInt(await pool.assetKind()) !== kind || BigInt(await pool.protocolVersion()) !== 1n)
      throw new Error(`Integrated deployment ${label} kind/version mismatch`);
  }
  for (const [value, expected, label] of [
    [await shieldedErc20Pool.TOKEN(), tokenAddress, "pool token"],
    [await shieldedPoolFactory.DEEP_TOKEN(), tokenAddress, "factory DEEP token"],
    [await shieldedPoolFactory.LINEAGE_INDEX(), lineageAddress, "factory lineage"],
    [await shieldedPoolFactory.VERIFIER(), adapterAddress, "factory verifier"],
    [await shieldedPoolFactory.NATIVE_POOL(), nativeAddress, "factory native pool"],
    [await shieldedPoolFactory.AUTHORIZATION_STATE(), stateAddress, "factory authorization state"],
    [await shieldedPoolFactory.RECEIVE_VERIFIER(), receiveRouterAddress, "factory receive verifier"],
    [await identityAuthorizationState.VERIFIER(), await identityCounterVerifierAdapter.getAddress(), "counter verifier adapter"],
    [await identityCounterVerifierAdapter.VERIFIER(), await identityCounterUpdateVerifier.getAddress(), "owner authorization verifier"],
    [await receivePresentationVerifierRouter.RECEIVE_VERIFIER(), await receivePresentationVerifier.getAddress(), "receive verifier"],
    [await receivePresentationVerifierRouter.FUND_VERIFIER(), await fundReceivePresentationVerifier.getAddress(), "Fund receive verifier"],
    [await privateLetterArchive.AUTHORIZATION_STATE(), stateAddress, "letter authorization state"],
    [await privateLetterArchive.LETTER_VERIFIER(), await receivePresentationVerifier.getAddress(), "letter verifier"],
    [await privateLetterArchive.POOL_FACTORY(), await shieldedPoolFactory.getAddress(), "letter pool factory"],
    [await privateLetterArchive.DEEP_FAMILY(), await deployed.deepFamily.getAddress(), "letter family"],
    [await shieldedPoolFactory.poolFor(tokenAddress), deepPoolAddress, "factory DEEP pool"],
    [
      await shieldedPoolFactory.poolFor("0x0000000000000000000000000000000000000000"),
      nativeAddress,
      "factory native registry",
    ],
  ]) {
    if (!sameAddress(value, expected))
      throw new Error(`Integrated deployment ${label} binding mismatch`);
  }
  for (const [action, spec] of Object.entries(SHIELDED_DEPLOYMENT_CIRCUITS)) {
    const verifierAddress = await deployed.shieldedVerifiers[action].getAddress();
    if (
      !sameAddress(await adapter[spec.adapterVerifierGetter](), verifierAddress) ||
      (SHIELDED_ACTIONS.includes(action) && !sameAddress(await adapter.verifierForPurpose(spec.proofPurpose), verifierAddress))
    ) {
      throw new Error(`Integrated deployment ${action} verifier binding mismatch`);
    }
  }
};

// Deploy a UUPS proxy: deploy the implementation, then an ERC1967 proxy (UUPSProxy)
// pointing at it with the encoded initialize() calldata. `deployContract` is deliberately
// injected so live release tooling can journal the nonce before each transaction is broadcast.
const deployUUPSProxy = async (ethers, deployer, factory, initArgs, deployContract) => {
  const impl = await deployContract("deepFamilyImplementation", factory);
  const implAddress = await impl.getAddress();
  const initData = factory.interface.encodeFunctionData("initialize", initArgs);
  const Proxy = await ethers.getContractFactory("UUPSProxy", deployer);
  const proxy = await deployContract("deepFamilyProxy", Proxy, [implAddress, initData]);
  const proxyAddress = await proxy.getAddress();
  return { implAddress, proxyAddress };
};

/** Verify the ceremony once, then bind the deployable bytecode to those same artifacts at broadcast. */
export const prepareMainnetDeployment = async () => {
  const root = process.cwd();
  const ptauPath = resolveProductionPtauPath({ root });
  const evidence = await checkShieldedReleaseEvidence({ root, ptauPath });
  const verification = await verifyAllProductionCeremonies({ root, ptauPath });
  if (
    verification.shielded.manifestSha256 !== evidence.manifestSha256 ||
    verification.shielded.circuitCount !== evidence.circuitCount
  ) {
    throw new Error("Verified shielded ceremony does not match the approved release evidence");
  }
  return {
    verification,
    async deploy(connection, options) {
      const core = inspectZkReleaseArtifacts({
        root,
        requireProduction: true,
        requireBuiltR1cs: true,
      });
      const shielded = await checkShieldedReleaseEvidence({ root, ptauPath });
      if (
        core.manifestSha256 !== verification.core.manifestSha256 ||
        core.transcriptSha256 !== verification.core.transcriptSha256 ||
        shielded.manifestSha256 !== verification.shielded.manifestSha256
      ) {
        throw new Error("Production artifacts changed after ceremony verification");
      }
      const build = await readProductionBuildInfoState(connection.ethers, {
        root,
        artifacts: options.artifacts,
        releaseArtifactNames: RELEASE_ARTIFACT_NAMES,
      });
      if (!build.productionSettingsMatched || !build.artifactProvenanceMatched) {
        throw new Error(
          "Rebuild the verified sources with the production Hardhat profile before deployment",
        );
      }
      return deployIntegratedContracts(connection, options, false);
    },
  };
};

export const deployIntegratedSystem = async (hreOrConnection, options = {}) => {
  const connection = await resolveConnection(hreOrConnection);
  const params = { ...options, artifacts: options.artifacts ?? hreOrConnection?.artifacts };
  if (await isProductionTimelockNetwork({ connection, provider: connection.ethers.provider })) {
    const mainnet = await prepareMainnetDeployment();
    return mainnet.deploy(connection, params);
  }
  return deployIntegratedContracts(connection, params, isLocalDevNetwork(connection));
};

const deployIntegratedContracts = async (
  connection,
  {
    writeDeployments = false,
    signer,
    artifacts: currentArtifacts,
    transactionConfirmations = 1,
    transactionTimeoutMs = 0,
    transactionExecutor,
    onTransactionSubmitted,
    onTransactionReceipt,
    deploymentDirectory,
    governanceOwner: configuredGovernanceOwner,
    governanceMultisig = process.env.GOVERNANCE_SAFE_ADDRESS,
    governanceMultisigProfile = process.env.GOVERNANCE_SAFE_PROFILE,
  },
  isLocalDev,
) => {
  const { ethers } = connection;
  await assertTransientStorageSupport(ethers.provider);
  const [defaultSigner] = await ethers.getSigners();
  const deployer = signer ?? defaultSigner;
  const deployerAddress = await deployer.getAddress();
  if (!Number.isSafeInteger(transactionConfirmations) || transactionConfirmations < 1) {
    throw new Error("transactionConfirmations must be a positive safe integer");
  }
  if (!Number.isSafeInteger(transactionTimeoutMs) || transactionTimeoutMs < 0) {
    throw new Error("transactionTimeoutMs must be a non-negative safe integer");
  }
  if (transactionExecutor !== undefined && typeof transactionExecutor !== "function") {
    throw new Error("transactionExecutor must be a function when provided");
  }
  if (onTransactionSubmitted !== undefined && typeof onTransactionSubmitted !== "function") {
    throw new Error("onTransactionSubmitted must be a function when provided");
  }
  if (onTransactionReceipt !== undefined && typeof onTransactionReceipt !== "function") {
    throw new Error("onTransactionReceipt must be a function when provided");
  }
  if (deploymentDirectory !== undefined && writeDeployments !== true) {
    throw new Error("deploymentDirectory requires writeDeployments=true");
  }
  const transactionReceipts = {};
  const executeTransaction = async (label, transactionRequest, kind = "call") => {
    let receipt;
    if (transactionExecutor) {
      try {
        receipt = await transactionExecutor({
          label, kind, transactionRequest, signer: deployer,
          transactionConfirmations, transactionTimeoutMs,
        });
      } catch (error) {
        // An injected executor owns its submit/confirm boundary; preserve that stage.
        throw normalizeChainError(error);
      }
    } else {
      ({ receipt } = await executeChainTransaction({
        provider: deployer.provider,
        send: () => deployer.sendTransaction(transactionRequest),
        replacementPolicy: kind === "deployment" ? "reject" : "fee-only",
        confirmations: transactionConfirmations,
        timeoutMs: transactionTimeoutMs,
        onTransactionSubmitted: (transaction) => onTransactionSubmitted?.(label, transaction, { kind }),
        label,
      }));
    }
    if (!receipt) throw new Error(`${label} transaction was not confirmed`);
    if (Number(receipt.status) !== 1) throw new Error(`${label} transaction reverted`);
    transactionReceipts[label] = receipt;
    await onTransactionReceipt?.(label, receipt);
    return receipt;
  };
  const deployContract = async (label, factory, args = []) => {
    const transactionRequest = await factory.getDeployTransaction(...args);
    const receipt = await executeTransaction(label, transactionRequest, "deployment");
    if (!receipt.contractAddress || !ethers.isAddress(receipt.contractAddress)) {
      throw new Error(`${label} receipt does not contain a deployment address`);
    }
    const address = ethers.getAddress(receipt.contractAddress);
    if ((await readConfirmedDetails(receipt.hash, () => ethers.provider.getCode(address))) === "0x") {
      throw new Error(`${label} has no runtime code at ${address}`);
    }
    return instrumentChainContract(factory.attach(address));
  };

  // Validate the GovernanceTimelock up front so a misconfigured live deployment fails before any
  // contracts are created, rather than leaving orphaned modules after a late-stage throw. Local
  // dev networks (edr-simulated / non-Mainnet localhost) keep the deployer as owner.
  const governanceOwner = configuredGovernanceOwner ?? process.env.GOVERNANCE_TIMELOCK_ADDRESS;
  const hasGovernanceOwner =
    Boolean(governanceOwner) &&
    ethers.isAddress(governanceOwner) &&
    governanceOwner !== ethers.ZeroAddress;
  if (!hasGovernanceOwner && !isLocalDev) {
    throw new Error(
      `GOVERNANCE_TIMELOCK_ADDRESS must be set to a valid nonzero address before deploying a ` +
        `UUPS proxy to ` +
        `a live network (got ${governanceOwner ?? "unset"}); otherwise unilateral upgrade ` +
        `authority would remain on the deployer key.`,
    );
  }
  if (hasGovernanceOwner && !isLocalDev) {
    await assertGovernanceOwnerInvariants({
      connection,
      ethers,
      artifacts: currentArtifacts,
      address: ethers.getAddress(governanceOwner),
      governanceMultisig,
      governanceMultisigProfile,
      enforceProductionDeploymentDelay: true,
    });
  }

  const Token = await ethers.getContractFactory("DeepFamilyToken", deployer);
  const token = await deployContract("deepFamilyToken", Token);

  const PoseidonT5 = await ethers.getContractFactory("PoseidonT5", deployer);
  const poseidonT5 = await deployContract("poseidonT5", PoseidonT5);

  const NFTProfileLib = await ethers.getContractFactory("NFTProfileLib", deployer);
  const nftProfileLib = await deployContract("nftProfileLib", NFTProfileLib);
  const nftArtworkRenderer = await deployContract(
    "nftArtworkRenderer",
    await ethers.getContractFactory("NFTArtworkRenderer", deployer),
  );

  const PersonCommitmentVerifier = await ethers.getContractFactory(
    "PersonCommitmentVerifier",
    deployer,
  );
  const personCommitmentVerifier = await deployContract(
    "personCommitmentVerifier",
    PersonCommitmentVerifier,
  );

  const MintDisclosureVerifier = await ethers.getContractFactory(
    "MintDisclosureVerifier",
    deployer,
  );
  const mintDisclosureVerifier = await deployContract(
    "mintDisclosureVerifier",
    MintDisclosureVerifier,
  );

  const tokenAddress = await token.getAddress();
  const poseidonT5Address = await poseidonT5.getAddress();
  const nftProfileLibAddress = await nftProfileLib.getAddress();
  const nftArtworkRendererAddress = await nftArtworkRenderer.getAddress();
  const personCommitmentVerifierAddress = await personCommitmentVerifier.getAddress();
  const mintDisclosureVerifierAddress = await mintDisclosureVerifier.getAddress();

  // All verifier targets must exist before the single adapter fixes its seven routes.
  const shieldedVerifiers = {};
  for (const [action, spec] of Object.entries(SHIELDED_DEPLOYMENT_CIRCUITS)) {
    shieldedVerifiers[action] = await deployContract(
      spec.verifierLabel,
      await ethers.getContractFactory(spec.verifierContractName, deployer),
    );
  }
  const Groth16VerifierAdapter = await ethers.getContractFactory(
    "Groth16VerifierAdapter",
    deployer,
  );
  const groth16VerifierAdapter = await deployContract(
    "groth16VerifierAdapter",
    Groth16VerifierAdapter,
    [
      personCommitmentVerifierAddress,
      mintDisclosureVerifierAddress,
      await Promise.all(
        Object.keys(SHIELDED_DEPLOYMENT_CIRCUITS).map((action) =>
          shieldedVerifiers[action].getAddress(),
        ),
      ),
    ],
  );
  const groth16VerifierAdapterAddress = await groth16VerifierAdapter.getAddress();

  // Install the initial artwork renderer atomically with the proxy.
  const DeepFamily = await ethers.getContractFactory("DeepFamily", {
    signer: deployer,
    libraries: {
      PoseidonT5: poseidonT5Address,
      NFTProfileLib: nftProfileLibAddress,
    },
  });
  const { implAddress: deepFamilyImplementationAddress, proxyAddress: deepFamilyAddress } =
    await deployUUPSProxy(
      ethers,
      deployer,
      DeepFamily,
      [tokenAddress, deployerAddress, nftArtworkRendererAddress],
      deployContract,
    );
  const deepFamily = instrumentChainContract(await ethers.getContractAt("DeepFamily", deepFamilyAddress, deployer));
  if (!sameAddress(await deepFamily.artworkRenderer(), nftArtworkRendererAddress))
    throw new Error("DeepFamily artwork renderer binding mismatch");

  const bound = await token.deepFamilyContract().catch(() => ethers.ZeroAddress);
  if (bound === ethers.ZeroAddress) {
    await executeTransaction(
      "tokenInitialize",
      await token.initialize.populateTransaction(deepFamilyAddress),
    );
  }
  const configuredMain = await token.deepFamilyContract();
  const tokenOwner = await token.owner();
  if (
    !sameAddress(configuredMain, deepFamilyAddress) ||
    !sameAddress(tokenOwner, ethers.ZeroAddress)
  ) {
    throw new Error(
      `DeepFamilyToken initialization invariant failed: main=${configuredMain}, owner=${tokenOwner}; ` +
        `expected main=${deepFamilyAddress}, owner=${ethers.ZeroAddress}`,
    );
  }

  const DeepFamilyArchive = await ethers.getContractFactory("DeepFamilyArchive", deployer);
  const archive = await deployContract("deepFamilyArchive", DeepFamilyArchive, [deepFamilyAddress]);
  const archiveAddress = await archive.getAddress();

  await executeTransaction(
    "setArchive",
    await deepFamily.setArchive.populateTransaction(archiveAddress),
  );
  const [configuredArchive, archiveMain] = await Promise.all([
    deepFamily.archive(),
    archive.DEEP_FAMILY(),
  ]);
  if (
    !sameAddress(configuredArchive, archiveAddress) ||
    !sameAddress(archiveMain, deepFamilyAddress)
  ) {
    throw new Error(
      `DeepFamilyArchive binding invariant failed: DeepFamily archive=${configuredArchive}, ` +
        `archive.DEEP_FAMILY=${archiveMain}; expected ${archiveAddress}/${deepFamilyAddress}`,
    );
  }

  const DeepFamilyReader = await ethers.getContractFactory("DeepFamilyReader", deployer);
  const deepFamilyReader = await deployContract("deepFamilyReader", DeepFamilyReader, [
    deepFamilyAddress,
  ]);
  const deepFamilyReaderAddress = await deepFamilyReader.getAddress();

  // Register each immutable (purpose, circuitId) route. Purpose namespaces are independent.
  const ensureVerifierRoute = async (label, purpose, circuitId) => {
    const current = await deepFamily.verifierRegistry(purpose, circuitId);
    if (sameAddress(current, groth16VerifierAdapterAddress)) return;
    if (!sameAddress(current, ethers.ZeroAddress)) {
      throw new Error(
        `${label} route already points at ${current}, expected ${groth16VerifierAdapterAddress}`,
      );
    }
    await checkVerifierRoute(groth16VerifierAdapter, purpose, circuitId);
    await executeTransaction(
      label,
      await deepFamily.setCircuitVerifier.populateTransaction(
        purpose,
        circuitId,
        groth16VerifierAdapterAddress,
      ),
    );
  };
  await ensureVerifierRoute(
    "setPersonRelationVerifier",
    PROOF_PURPOSE_PERSON_RELATION,
    PERSON_RELATION_CIRCUIT_ID,
  );
  await ensureVerifierRoute(
    "setMintDisclosureVerifier",
    PROOF_PURPOSE_MINT_DISCLOSURE,
    MINT_DISCLOSURE_CIRCUIT_ID,
  );

  // DeepFamily reports every legitimacy change to the lineage index, so the index must be bound
  // before the first person is added. PoseidonT5 is shared with DeepFamily; T3, T4 and T6 are
  // linked only into the index.
  const poseidonT3 = await deployContract(
    "poseidonT3",
    await ethers.getContractFactory("PoseidonT3", deployer),
  );
  const poseidonT4 = await deployContract(
    "poseidonT4",
    await ethers.getContractFactory("PoseidonT4", deployer),
  );
  const poseidonT6 = await deployContract(
    "poseidonT6",
    await ethers.getContractFactory("PoseidonT6", deployer),
  );
  const lineageLibraries = {
    PoseidonT3: await poseidonT3.getAddress(),
    PoseidonT4: await poseidonT4.getAddress(),
    PoseidonT5: poseidonT5Address,
    PoseidonT6: await poseidonT6.getAddress(),
  };
  const DeepFamilyLineageIndex = await ethers.getContractFactory("DeepFamilyLineageIndex", {
    signer: deployer,
    libraries: lineageLibraries,
  });
  const lineageIndex = await deployContract("deepFamilyLineageIndex", DeepFamilyLineageIndex, [
    deepFamilyAddress,
  ]);
  const lineageIndexAddress = await lineageIndex.getAddress();
  await executeTransaction(
    "setLineageIndex",
    await deepFamily.setLineageIndex.populateTransaction(lineageIndexAddress),
  );
  const [configuredLineageIndex, lineageIndexMain] = await Promise.all([
    deepFamily.lineageIndex(),
    lineageIndex.DEEP_FAMILY(),
  ]);
  if (
    !sameAddress(configuredLineageIndex, lineageIndexAddress) ||
    !sameAddress(lineageIndexMain, deepFamilyAddress)
  ) {
    throw new Error(
      `DeepFamilyLineageIndex binding invariant failed: DeepFamily lineageIndex=` +
        `${configuredLineageIndex}, index.DEEP_FAMILY=${lineageIndexMain}; expected ` +
        `${lineageIndexAddress}/${deepFamilyAddress}`,
    );
  }

  const receive = {};
  const receiveAddresses = { deepFamily: deepFamilyAddress, poseidonT3: lineageLibraries.PoseidonT3, poseidonT4: lineageLibraries.PoseidonT4 };
  for (const { contractName, property } of RECEIVE_DEPLOYMENT_CONTRACTS) {
    if (property === "privateLetterArchive") continue;
    receive[property] = await deployContract(property,
      await ethers.getContractFactory(contractName, { signer: deployer, libraries: receiveDeploymentLibraries(property, receiveAddresses) }),
      receiveDeploymentConstructorArgs(property, receiveAddresses));
    receiveAddresses[property] = await receive[property].getAddress();
  }
  const ShieldedNativePool = await ethers.getContractFactory("ShieldedNativePool", {
    signer: deployer,
    libraries: { PoseidonT3: lineageLibraries.PoseidonT3 },
  });
  const shieldedNativePool = await deployContract("shieldedNativePool", ShieldedNativePool, [
    lineageIndexAddress,
    groth16VerifierAdapterAddress,
    receiveAddresses.identityAuthorizationState,
    receiveAddresses.receivePresentationVerifierRouter,
  ]);
  const ShieldedPoolFactory = await ethers.getContractFactory("ShieldedPoolFactory", {
    signer: deployer,
    libraries: { PoseidonT3: lineageLibraries.PoseidonT3 },
  });
  const shieldedPoolFactory = await deployContract("shieldedPoolFactory", ShieldedPoolFactory, [
    tokenAddress,
    lineageIndexAddress,
    groth16VerifierAdapterAddress,
    await shieldedNativePool.getAddress(),
    receiveAddresses.identityAuthorizationState,
    receiveAddresses.receivePresentationVerifierRouter,
  ]);
  receiveAddresses.shieldedPoolFactory = await shieldedPoolFactory.getAddress();
  receive.privateLetterArchive = await deployContract("privateLetterArchive",
    await ethers.getContractFactory("PrivateLetterArchive", deployer),
    receiveDeploymentConstructorArgs("privateLetterArchive", receiveAddresses));
  const shieldedErc20Pool = instrumentChainContract(await ethers.getContractAt(
    "ShieldedErc20Pool",
    await shieldedPoolFactory.poolFor(tokenAddress),
    deployer,
  ));
  const shielded = {
    ...receive,
    shieldedVerifiers,
    shieldedNativePool,
    shieldedPoolFactory,
    shieldedErc20Pool,
  };
  await assertIntegratedShieldedWiring({
    token,
    deepFamily,
    lineageIndex,
    groth16VerifierAdapter,
    ...shielded,
  });

  // Hand DeepFamily upgrade/configuration ownership to governance (intended: timelock + multisig).
  // DeepFamilyToken already retired its bootstrap owner during initialize(), so it intentionally
  // remains ownerless. Must run after verifier registration, which requires the deployer to still
  // be the DeepFamily owner.
  // With UUPS the owner can replace the entire implementation, so on live networks a governance
  // GovernanceTimelock is mandatory (validated up front). Local dev networks always keep the
  // deployer as owner so owner-only test/dev flows keep working even if
  // GOVERNANCE_TIMELOCK_ADDRESS leaks in from .env.
  if (hasGovernanceOwner && !isLocalDev) {
    const currentOwner = await deepFamily.owner();
    if (!sameAddress(currentOwner, governanceOwner)) {
      if (!sameAddress(currentOwner, deployerAddress)) {
        throw new Error(
          `DeepFamily owner=${currentOwner}; expected deployer ${deployerAddress} or governance ` +
            `owner ${governanceOwner}`,
        );
      }
      await executeTransaction(
        "transferDeepFamilyOwnership",
        await deepFamily.transferOwnership.populateTransaction(governanceOwner),
      );
    }
  }

  if (writeDeployments) {
    const artifacts = currentArtifacts;

    if (!artifacts?.readArtifact) {
      throw new Error(
        "writeDeployments=true requires passing Hardhat hre (with artifacts) to deployIntegratedSystem",
      );
    }

    const tokenArtifact = await artifacts.readArtifact("DeepFamilyToken");
    const deepArtifact = await artifacts.readArtifact("DeepFamily");
    const archiveArtifact = await artifacts.readArtifact("DeepFamilyArchive");
    const readerArtifact = await artifacts.readArtifact("DeepFamilyReader");
    const poseidonT5Artifact = await artifacts.readArtifact("PoseidonT5");
    const nftProfileLibArtifact = await artifacts.readArtifact("NFTProfileLib");
    const personVerifierArtifact = await artifacts.readArtifact("PersonCommitmentVerifier");
    const nameVerifierArtifact = await artifacts.readArtifact("MintDisclosureVerifier");
    const groth16AdapterArtifact = await artifacts.readArtifact("Groth16VerifierAdapter");

    await writeDeployment(
      connection,
      "DeepFamilyToken",
      tokenAddress,
      tokenArtifact.abi,
      {},
      deploymentDirectory,
    );
    await writeDeployment(
      connection,
      "PoseidonT5",
      poseidonT5Address,
      poseidonT5Artifact.abi,
      {},
      deploymentDirectory,
    );
    await writeDeployment(
      connection,
      "NFTProfileLib",
      nftProfileLibAddress,
      nftProfileLibArtifact.abi,
      {},
      deploymentDirectory,
    );
    await writeDeployment(
      connection,
      "NFTArtworkRenderer",
      nftArtworkRendererAddress,
      (await artifacts.readArtifact("NFTArtworkRenderer")).abi,
      {},
      deploymentDirectory,
    );
    await writeDeployment(
      connection,
      "PersonCommitmentVerifier",
      personCommitmentVerifierAddress,
      personVerifierArtifact.abi,
      {},
      deploymentDirectory,
    );
    await writeDeployment(
      connection,
      "MintDisclosureVerifier",
      mintDisclosureVerifierAddress,
      nameVerifierArtifact.abi,
      {},
      deploymentDirectory,
    );
    await writeDeployment(
      connection,
      "Groth16VerifierAdapter",
      groth16VerifierAdapterAddress,
      groth16AdapterArtifact.abi,
      {},
      deploymentDirectory,
    );
    await writeDeployment(
      connection,
      "DeepFamily",
      deepFamilyAddress,
      deepArtifact.abi,
      {
        implementationAddress: deepFamilyImplementationAddress,
      },
      deploymentDirectory,
    );
    await writeDeployment(
      connection,
      "DeepFamilyArchive",
      archiveAddress,
      archiveArtifact.abi,
      { deepFamilyAddress },
      deploymentDirectory,
    );
    await writeDeployment(
      connection,
      "DeepFamilyReader",
      deepFamilyReaderAddress,
      readerArtifact.abi,
      {},
      deploymentDirectory,
    );
    for (const [contractName, address] of [
      ["PoseidonT3", lineageLibraries.PoseidonT3],
      ["PoseidonT4", lineageLibraries.PoseidonT4],
      ["PoseidonT6", lineageLibraries.PoseidonT6],
    ]) {
      await writeDeployment(
        connection,
        contractName,
        address,
        (await artifacts.readArtifact(contractName)).abi,
        {},
        deploymentDirectory,
      );
    }
    await writeDeployment(
      connection,
      "DeepFamilyLineageIndex",
      lineageIndexAddress,
      (await artifacts.readArtifact("DeepFamilyLineageIndex")).abi,
      { deepFamilyAddress },
      deploymentDirectory,
    );
    for (const record of INTEGRATED_DEPLOYMENT_RECORDS.filter((item) =>
      item.property.startsWith("shielded") || RECEIVE_DEPLOYMENT_CONTRACTS.some(({property}) => property === item.property),
    )) {
      const contract = integratedDeploymentContract(shielded, record.property);
      await writeDeployment(
        connection,
        record.deploymentName,
        await contract.getAddress(),
        (await artifacts.readArtifact(record.contractName)).abi,
        { deploymentBlock: transactionReceipts[record.transactionLabel].blockNumber },
        deploymentDirectory,
      );
    }
  }

  return {
    deployerAddress,
    token,
    poseidonT5,
    nftProfileLib,
    nftArtworkRenderer,
    personCommitmentVerifier,
    mintDisclosureVerifier,
    groth16VerifierAdapter,
    deepFamily,
    archive,
    deepFamilyReader,
    poseidonT3,
    poseidonT4,
    poseidonT6,
    lineageIndex,
    deepFamilyImplementationAddress,
    transactionReceipts,
    ...shielded,
  };
};

export const ensureIntegratedSystem = async (
  hreOrConnection,
  { writeDeployments, artifacts: artifactReader, allowNewDeployment = false } = {},
) => {
  const connection = await resolveConnection(hreOrConnection);
  if (connection.__deepfamilyIntegrated?.shieldedErc20Pool) {
    return connection.__deepfamilyIntegrated;
  }
  const { ethers } = connection;
  const [signer] = await ethers.getSigners();
  const artifacts = artifactReader ?? hreOrConnection?.artifacts ?? null;
  const local = isLocalDevNetwork(connection);
  const shouldWrite =
    writeDeployments ??
    (local && !isEphemeralNetwork(connection) && Boolean(artifacts?.readArtifact));
  const records = await Promise.all(
    INTEGRATED_DEPLOYMENT_RECORDS.map(async (spec) => ({
      ...spec,
      deployment: await safeReadDeployment(connection, spec.deploymentName),
    })),
  );
  const present = records.filter((item) => item.deployment?.address);
  if (present.length === 0 && !local) {
    if (!allowNewDeployment) {
      throw new Error(
        "No deployment metadata exists for this live network; refusing to deploy a new system from an operational task. Run the explicit integrated deployment command first.",
      );
    }
    if (writeDeployments !== true || !artifacts?.readArtifact) {
      throw new Error(
        "A new live-network deployment must persist its complete current artifact metadata; set writeDeployments=true and pass Hardhat artifacts.",
      );
    }
  }
  if (present.length > 0 && present.length !== records.length) {
    const message = `Deployment metadata is partial (${present.map((item) => item.deploymentName).join(", ")}); refusing to treat this network as a fresh deployment`;
    if (!local) throw new Error(message);
    console.warn(`[deployment] ${message}; deploying a fresh local module set`);
  }
  if (present.length === records.length) {
    try {
      const byName = Object.fromEntries(
        records.map((item) => [item.deploymentName, item.deployment]),
      );
      const implementation = await assertErc1967Proxy(ethers, "DeepFamily", byName.DeepFamily);
      const deepFamily = instrumentChainContract(
        await ethers.getContractAt("DeepFamily", byName.DeepFamily.address, signer),
      );
      // A governance switch can outlive the local address book. Validate the active renderer
      // against the current artifact before refreshing any deployment records.
      byName.NFTArtworkRenderer.address = await deepFamily.artworkRenderer();
      await assertDeploymentCode(
        ethers,
        records.map((item) => [item.deploymentName, item.deployment]),
      );
      const deployed = {
        deepFamily,
        deepFamilyImplementationAddress: implementation,
        shieldedVerifiers: {},
      };
      for (const record of records) {
        if (record.deploymentName === "DeepFamily") continue;
        const contract = instrumentChainContract(await ethers.getContractAt(
          record.contractName,
          record.deployment.address,
          signer,
        ));
        const parts = record.property.split(".");
        const target = parts.length === 1 ? deployed : deployed[parts[0]];
        target[parts.at(-1)] = contract;
      }
      const libraries = Object.fromEntries(
        ["PoseidonT3", "PoseidonT4", "PoseidonT5", "PoseidonT6"].map((name) => [
          name,
          byName[name].address,
        ]),
      );
      if (artifacts?.readArtifact) {
        await assertCurrentArtifactSet({
          connection,
          ethers,
          artifacts,
          deepFamilyImplementation: implementation,
          deployments: records
            .filter((record) => record.deploymentName !== "DeepFamily")
            .map((record) => ({
              contractName: record.contractName,
              deployment: record.deployment,
              spec:
                record.contractName === "IdentityAuthorizationState"
                  ? { libraries: { PoseidonT3: libraries.PoseidonT3, PoseidonT4: libraries.PoseidonT4 } }
                  : record.contractName === "DeepFamilyLineageIndex"
                  ? { libraries }
                  : ["ShieldedErc20Pool", "ShieldedNativePool", "ShieldedPoolFactory"].includes(
                        record.contractName,
                      )
                    ? { libraries: { PoseidonT3: libraries.PoseidonT3 } }
                    : {
                        needsLibraries: false,
                        librarySelfAddress: POSEIDON_LIBRARIES.includes(record.contractName),
                      },
            })),
        });
      }
      const [personBackend, disclosureBackend] = await Promise.all([
        deployed.groth16VerifierAdapter.personVerifier(),
        deployed.groth16VerifierAdapter.mintDisclosureVerifier(),
      ]);
      if (
        !sameAddress(personBackend, byName.PersonCommitmentVerifier.address) ||
        !sameAddress(disclosureBackend, byName.MintDisclosureVerifier.address)
      ) {
        throw new Error(
          "Deployment wiring mismatch: Groth16 adapter backend verifiers do not match the recorded PersonCommitmentVerifier/MintDisclosureVerifier deployments",
        );
      }
      await assertExistingIntegratedWiring({
        ethers,
        ...deployed,
        expectedGroth16Adapter: byName.Groth16VerifierAdapter,
      });
      await assertExistingLineageWiring(deployed);
      await assertIntegratedShieldedWiring(deployed);
      await assertExistingGovernanceOwner(connection, ethers, artifacts, [
        { contractName: "DeepFamily", contract: deployed.deepFamily },
      ]);
      if (shouldWrite) {
        if (!artifacts?.readArtifact)
          throw new Error(
            "Persisting deployments requires passing Hardhat artifacts to ensureIntegratedSystem",
          );
        for (const record of records) {
          await refreshExistingDeployment(connection, artifacts, ethers, {
            contractName: record.contractName,
            deploymentName: record.deploymentName,
            contract: integratedDeploymentContract(deployed, record.property),
            isProxy: record.deploymentName === "DeepFamily",
          });
        }
      }
      connection.__deepfamilyIntegrated = deployed;
      return deployed;
    } catch (error) {
      if (!local) throw error;
      console.warn(
        `[deployment] Existing local module set is stale or inconsistent; deploying a fresh set: ${error?.message || error}`,
      );
    }
  }
  const deployed = await deployIntegratedSystem(connection, {
    writeDeployments: shouldWrite,
    signer,
    artifacts,
  });
  connection.__deepfamilyIntegrated = deployed;
  return deployed;
};
