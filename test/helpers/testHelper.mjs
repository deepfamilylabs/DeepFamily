import {
  encodeStoryRecord,
  buildMintProfile,
  computeMintContext,
  mintBirthCutoff,
  computeDisclosureBinding as bind,
} from "@deepfamily/protocol-core";
/**
 * Contract-test helpers for the person relationship proof ABI.
 *
 * These helpers intentionally use always-true verifier stubs. They exercise the
 * contract's routing and business bindings without generating Groth16 proofs.
 */
import { AbiCoder } from "ethers";
import { poseidon4 } from "poseidon-lite";
import {
  buildPersonRelationInput,
  canonicalizeFullName,
  computeAtomicSuiteCommitment,
} from "../../lib/personCommitmentProof.js";

export const PROOF_PURPOSE_PERSON_RELATION = 0;
export const PROOF_PURPOSE_MINT_DISCLOSURE = 1;
export const STUB_CIRCUIT_ID = 0x7fff0001;
export const STUB_PROOF_ENCODING_ID = 1;

const SNARK_FIELD = 21888242871839275222246405745257275088548364400416034343698204186575808495617n;
const DOMAIN_NAME_SECRET = 1001n;
const DOMAIN_IDENTITY = 1002n;

function resolveIdentitySuiteId(source = {}, fallback = 1) {
  const identitySuiteId = source.identitySuiteId;
  const roleSuiteId = source.selfSuiteId;
  if (
    identitySuiteId !== undefined &&
    roleSuiteId !== undefined &&
    BigInt(identitySuiteId) !== BigInt(roleSuiteId)
  ) {
    throw new Error("identitySuiteId and selfSuiteId must identify the same atomic suite");
  }
  return BigInt(identitySuiteId ?? roleSuiteId ?? fallback);
}

export function computeSuiteCommitment(identitySuiteId = 1) {
  return computeAtomicSuiteCommitment(BigInt(identitySuiteId));
}

export function computeNameField(ethers, fullName) {
  const canonicalFullName = canonicalizeFullName(fullName);
  const domainBytes = ethers.toUtf8Bytes("deepfamily:name-prehash:v1");
  const nameBytes = ethers.toUtf8Bytes(canonicalFullName);
  return BigInt(ethers.keccak256(ethers.concat([domainBytes, nameBytes]))) % SNARK_FIELD;
}

export function packBirthGenderField({
  birthYear = 0,
  birthMonth = 0,
  birthDay = 0,
  gender = 0,
  isBirthBC = false,
}) {
  return (
    (BigInt(birthYear) << 25n) |
    (BigInt(birthMonth) << 17n) |
    (BigInt(birthDay) << 9n) |
    (BigInt(gender) << 1n) |
    (isBirthBC ? 1n : 0n)
  );
}

export function computeNameSecretCommitment(
  ethers,
  fullName,
  derivedSecretField,
  identitySuiteId = 1,
) {
  return poseidon4([
    DOMAIN_NAME_SECRET,
    computeNameField(ethers, fullName),
    BigInt(derivedSecretField),
    computeSuiteCommitment(identitySuiteId),
  ]);
}

export function computeIdentityCommitment(
  ethers,
  fullName,
  basicInfo,
  identitySuiteId = 1,
  derivedSecretField = 0n,
) {
  const suiteCommitment = computeSuiteCommitment(identitySuiteId);
  const nameSecretCommitment = computeNameSecretCommitment(
    ethers,
    fullName,
    derivedSecretField,
    identitySuiteId,
  );
  return poseidon4([
    DOMAIN_IDENTITY,
    nameSecretCommitment,
    packBirthGenderField(basicInfo),
    suiteCommitment,
  ]);
}

export function computeDisclosureBinding(ethers, fullName, basicInfo, mintContext = 1n) {
  return bind({
    nameField: computeNameField(ethers, fullName),
    packedBirthGenderField: packBirthGenderField(basicInfo),
    disclosureMask: 31,
    birthCutoff: 20080101,
    mintContext,
  });
}

export async function stubMintArgs(ethers, family, minter, person, opts = {}) {
  const versionIndex = opts.versionIndex ?? 1;
  const avatar = opts.avatar ?? "0x";
  const payload = opts.storyPayload ?? "0x";
  const storyPayloadHash = opts.expectedStoryPayloadHash ?? ethers.keccak256(payload);
  const profile = buildMintProfile({
    identity: person,
    disclosureMask: opts.disclosureMask ?? 31,
    nickname: opts.nickname,
    supplement: opts,
  });
  const birthCutoff = mintBirthCutoff((await ethers.provider.getBlock("latest")).timestamp);
  const identityCommitment = computeProfileIdentityCommitment(ethers, person);
  const mintContext = computeMintContext({
    chainId: (await ethers.provider.getNetwork()).chainId,
    contractAddress: family.target,
    versionIndex,
    profile,
    avatar,
    storyPayloadHash,
  });
  const publicSignals = {
    identityCommitment,
    minter: BigInt(minter),
    suiteCommitment: computeSuiteCommitment(person.identitySuiteId),
    disclosureBinding: bind({
      nameField: computeNameField(ethers, person.fullName),
      packedBirthGenderField: packBirthGenderField(person),
      disclosureMask: profile.disclosureMask,
      birthCutoff,
      mintContext,
    }),
  };
  return [
    makeStubProof(opts.mintProofOverrides),
    publicSignals,
    versionIndex,
    birthCutoff,
    profile,
    avatar,
    payload,
    storyPayloadHash,
  ];
}

export function makeTestPerson(fullName, overrides = {}) {
  return {
    fullName,
    derivedSecretField: 0n,
    isBirthBC: false,
    birthYear: 1999,
    birthMonth: 0,
    birthDay: 0,
    gender: 1,
    ...overrides,
  };
}

export function computeProfileIdentityCommitment(ethers, person, opts = {}) {
  const identitySuiteId = resolveIdentitySuiteId(opts, resolveIdentitySuiteId(person));
  return computeIdentityCommitment(
    ethers,
    person.fullName,
    person,
    identitySuiteId,
    person.derivedSecretField ?? 0n,
  );
}

export function computePersonHash(ethers, identityCommitment) {
  return ethers.keccak256(ethers.zeroPadValue(ethers.toBeHex(identityCommitment), 32));
}

export function buildPersonCommitmentCircuitInput(
  person,
  father,
  mother,
  submitterAddress,
  opts = {},
) {
  const selfSuiteId = resolveIdentitySuiteId(opts, resolveIdentitySuiteId(person));
  const fatherSuiteId = father
    ? resolveIdentitySuiteId({ selfSuiteId: opts.fatherSuiteId }, resolveIdentitySuiteId(father))
    : 0n;
  const motherSuiteId = mother
    ? resolveIdentitySuiteId({ selfSuiteId: opts.motherSuiteId }, resolveIdentitySuiteId(mother))
    : 0n;

  return buildPersonRelationInput(person, father, mother, submitterAddress, {
    selfSuiteId,
    fatherSuiteId,
    motherSuiteId,
  });
}

/** Deploys a real lineage index for `deepFamily`, linking its own Poseidon T3/T4/T6 copies. */
export async function deployLineageIndex(ethers, deepFamilyAddress, poseidonT5Address) {
  const libraries = { PoseidonT5: poseidonT5Address };
  for (const name of ["PoseidonT3", "PoseidonT4", "PoseidonT6"]) {
    const library = await (await ethers.getContractFactory(name)).deploy();
    await library.waitForDeployment();
    libraries[name] = await library.getAddress();
  }
  const LineageIndex = await ethers.getContractFactory("DeepFamilyLineageIndex", { libraries });
  const lineageIndex = await LineageIndex.deploy(deepFamilyAddress);
  await lineageIndex.waitForDeployment();
  return lineageIndex;
}

export async function setupStubVerifiers(ethers, deepFamily) {
  const relationRoute = await deepFamily.verifierRegistry(
    PROOF_PURPOSE_PERSON_RELATION,
    STUB_CIRCUIT_ID,
  );
  const disclosureRoute = await deepFamily.verifierRegistry(
    PROOF_PURPOSE_MINT_DISCLOSURE,
    STUB_CIRCUIT_ID,
  );
  if (relationRoute !== ethers.ZeroAddress || disclosureRoute !== ethers.ZeroAddress) {
    if (relationRoute === ethers.ZeroAddress || disclosureRoute === ethers.ZeroAddress) {
      throw new Error("Stub verifier routes are only partially configured");
    }
    return {
      adapter: await ethers.getContractAt("Groth16VerifierAdapter", relationRoute),
      personVerifier: null,
      disclosureVerifier: null,
    };
  }

  const PersonVerifier = await ethers.getContractFactory(
    "contracts/test/StubPersonCommitmentVerifier.sol:StubPersonCommitmentVerifier",
  );
  const personVerifier = await PersonVerifier.deploy(true);
  await personVerifier.waitForDeployment();

  const DisclosureVerifier = await ethers.getContractFactory(
    "contracts/test/StubMintDisclosureVerifier.sol:StubMintDisclosureVerifier",
  );
  const disclosureVerifier = await DisclosureVerifier.deploy(true);
  await disclosureVerifier.waitForDeployment();

  const Adapter = await ethers.getContractFactory("Groth16VerifierAdapter");
  const adapter = await Adapter.deploy(
    await personVerifier.getAddress(),
    await disclosureVerifier.getAddress(),
    Array(8).fill(ethers.ZeroAddress),
  );
  await adapter.waitForDeployment();
  const adapterAddress = await adapter.getAddress();

  await (
    await deepFamily.setCircuitVerifier(
      PROOF_PURPOSE_PERSON_RELATION,
      STUB_CIRCUIT_ID,
      adapterAddress,
    )
  ).wait();
  await (
    await deepFamily.setCircuitVerifier(
      PROOF_PURPOSE_MINT_DISCLOSURE,
      STUB_CIRCUIT_ID,
      adapterAddress,
    )
  ).wait();

  return { personVerifier, disclosureVerifier, adapter };
}

export function makeStubProof(overrides = {}) {
  const normalizedOverrides = typeof overrides === "number" ? { circuitId: overrides } : overrides;
  return {
    circuitId: STUB_CIRCUIT_ID,
    proofEncodingId: STUB_PROOF_ENCODING_ID,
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
    ...normalizedOverrides,
  };
}

export function makeAddPersonPublicSignals(identityCommitment, submitterAddress, opts = {}) {
  const identitySuiteId = resolveIdentitySuiteId(opts);
  return {
    identityCommitment: BigInt(identityCommitment),
    fatherIdentityCommitment: BigInt(opts.fatherIdentityCommitment ?? 0n),
    motherIdentityCommitment: BigInt(opts.motherIdentityCommitment ?? 0n),
    submitterAndSelfSuiteId:
      opts.submitterAndSelfSuiteId ?? BigInt(submitterAddress) | (identitySuiteId << 160n),
  };
}

function resolveTestPerson(opts, prefix = "") {
  const key = prefix ? `${prefix}Person` : "person";
  if (opts[key] !== undefined) return opts[key];
  if (prefix) return null;
  return makeTestPerson(opts.fullName ?? "Test Person", {
    derivedSecretField: opts.derivedSecretField ?? 0n,
    isBirthBC: opts.isBirthBC ?? false,
    birthYear: opts.birthYear ?? 1999,
    birthMonth: opts.birthMonth ?? 0,
    birthDay: opts.birthDay ?? 0,
    gender: opts.gender ?? 1,
    identitySuiteId: opts.identitySuiteId ?? opts.selfSuiteId,
  });
}

/** Add one relationship version through the stub relation route. */
export async function addPerson(ethers, deepFamily, signer, identityCommitment, opts = {}) {
  const signerAddress = await signer.getAddress();
  const person = resolveTestPerson(opts);
  const fatherPerson = resolveTestPerson(opts, "father");
  const motherPerson = resolveTestPerson(opts, "mother");
  const identitySuiteId = resolveIdentitySuiteId(opts, resolveIdentitySuiteId(person));
  const built = buildPersonCommitmentCircuitInput(
    person,
    fatherPerson,
    motherPerson,
    signerAddress,
    {
      ...opts,
      ethers,
      selfSuiteId: identitySuiteId,
    },
  );

  const resolvedIdentityCommitment = built.person.identityCommitment;
  if (
    identityCommitment !== undefined &&
    identityCommitment !== null &&
    BigInt(identityCommitment) !== resolvedIdentityCommitment
  ) {
    throw new Error(
      "addPerson stub helper requires identityCommitment to match the relation input",
    );
  }

  const derivedFatherCommitment = built.father?.identityCommitment ?? 0n;
  const derivedMotherCommitment = built.mother?.identityCommitment ?? 0n;
  const fatherIdentityCommitment = BigInt(opts.fatherIdentityCommitment ?? derivedFatherCommitment);
  const motherIdentityCommitment = BigInt(opts.motherIdentityCommitment ?? derivedMotherCommitment);
  if (fatherPerson && fatherIdentityCommitment !== derivedFatherCommitment) {
    throw new Error("fatherIdentityCommitment does not match fatherPerson");
  }
  if (motherPerson && motherIdentityCommitment !== derivedMotherCommitment) {
    throw new Error("motherIdentityCommitment does not match motherPerson");
  }

  const publicSignals = makeAddPersonPublicSignals(resolvedIdentityCommitment, signerAddress, {
    selfSuiteId: identitySuiteId,
    fatherIdentityCommitment,
    motherIdentityCommitment,
  });
  const tx = await deepFamily
    .connect(signer)
    .addPersonVersion(
      makeStubProof(opts.proofOverrides),
      publicSignals,
      fatherIdentityCommitment === 0n ? 0 : (opts.fatherVersionIndex ?? 0),
      motherIdentityCommitment === 0n ? 0 : (opts.motherVersionIndex ?? 0),
    );
  await tx.wait();
  return built.person.personHash;
}

/** Full stubbed mint flow: add a relationship version, endorse, and mint. */
export async function mintPerson(
  ethers,
  deepFamily,
  signer,
  identityCommitment,
  fullName,
  opts = {},
) {
  const canonicalFullName = canonicalizeFullName(fullName);
  const identitySuiteId = resolveIdentitySuiteId(opts);
  const person = makeTestPerson(canonicalFullName, {
    derivedSecretField: opts.derivedSecretField ?? 0n,
    isBirthBC: opts.isBirthBC ?? false,
    birthYear: opts.birthYear ?? 1999,
    birthMonth: opts.birthMonth ?? 0,
    birthDay: opts.birthDay ?? 0,
    gender: opts.gender ?? 1,
    identitySuiteId,
  });
  const resolvedIdentityCommitment = computeProfileIdentityCommitment(ethers, person);
  if (
    identityCommitment !== undefined &&
    identityCommitment !== null &&
    BigInt(identityCommitment) !== resolvedIdentityCommitment
  ) {
    throw new Error(
      "mintPerson stub helper requires identityCommitment to match the disclosure input",
    );
  }

  const personHash = await addPerson(ethers, deepFamily, signer, resolvedIdentityCommitment, {
    ...opts,
    person,
    selfSuiteId: identitySuiteId,
  });
  const token = await ethers.getContractAt(
    "DeepFamilyToken",
    await deepFamily.DEEP_FAMILY_TOKEN_CONTRACT(),
  );
  const fee = await token.recentReward();
  await (await deepFamily.connect(signer).endorseVersion(personHash, 1, 0, fee)).wait();

  const storyPayload =
    opts.storyPayload ??
    (opts.story
      ? encodeStoryRecord({
          title: opts.storyTitle ?? "",
          content: opts.story,
          recordType: 0,
          attachmentURI: "",
        })
      : "0x");
  const args = await stubMintArgs(ethers, deepFamily, await signer.getAddress(), person, {
    ...opts,
    storyPayload,
  });
  const tx = await deepFamily.connect(signer).mintPersonVersionNFT(...args);
  const receipt = await tx.wait();

  return {
    personHash,
    identityCommitment: resolvedIdentityCommitment,
    person,
    profile: args[4],
    publicSignals: args[1],
    receipt,
  };
}
