import type { TFunction } from "i18next";
import { ChainOperationError, getChainErrorDetails, type ChainErrorDetails, type ChainErrorOptions, type TransactionErrorContext } from "@deepfamily/chain-client";

type SafeLogValue = string | number | boolean | null;

export type FriendlyError = TransactionErrorContext & {
  /** Public chain classification is independent of domain wording. */
  category?: ChainErrorDetails["category"];
  operation?: ChainErrorDetails["operation"];
  chainError?: ChainErrorDetails;
  type: string;
  message: string;
  details: string;
  reason?: string;
  code?: SafeLogValue;
  retryable?: boolean;
};

export type ChainFriendlyError = FriendlyError & {
  category: ChainErrorDetails["category"];
  operation: ChainErrorDetails["operation"];
  chainError: ChainErrorDetails;
};

export interface NormalizedError extends Error, TransactionErrorContext {
  category: ChainErrorDetails["category"];
  operation: ChainErrorDetails["operation"];
  chainError: ChainErrorDetails;
  type: string;
  details: string;
  reason?: string;
  code?: SafeLogValue;
  retryable?: boolean;
  i18n?: unknown;
  friendly?: FriendlyError;
}

export type SafeLogError = {
  name?: string;
  message?: string;
  shortMessage?: string;
  code?: SafeLogValue;
  reason?: string;
  stack?: string;
};

const truncate = (value: string, maxLen: number) => {
  if (!value) return value;
  if (value.length <= maxLen) return value;
  return value.slice(0, maxLen) + "…";
};

const MAX_ERROR_DETAILS_LENGTH = 1200;
const MAX_NESTED_STRING_COUNT = 80;
const MAX_NESTED_DEPTH = 6;
const MAX_OBJECT_KEYS_PER_LEVEL = 30;
const MAX_COLLECTED_STRING_LENGTH = 4096;

const STANDARD_ERROR_SELECTOR = "0x08c379a0";
const STANDARD_PANIC_SELECTOR = "0x4e487b71";

const WALLET_RPC_METHODS = new Set([
  "eth_accounts", "eth_requestAccounts", "eth_chainId", "eth_call", "eth_estimateGas",
  "eth_sendTransaction", "eth_getTransactionCount", "eth_blockNumber",
  "wallet_requestPermissions", "wallet_switchEthereumChain", "wallet_addEthereumChain",
]);

// Retain only a known method name for troubleshooting. Request parameters can
// include proof material or calldata and must never enter this diagnostic.
const getWalletRpcMethod = (error: any): string | undefined => {
  const candidates = [
    error?.info?.payload?.method,
    error?.payload?.method,
    error?.cause?.info?.payload?.method,
    error?.cause?.payload?.method,
    error?.error?.info?.payload?.method,
  ];
  return candidates.find((method) => typeof method === "string" && WALLET_RPC_METHODS.has(method));
};

/**
 * Return a minimal, whitelisted error shape safe for console logging.
 * Avoids leaking large nested objects that may contain sensitive UI state.
 */
export const sanitizeErrorForLogging = (error: any): SafeLogError => {
  if (error == null) return { message: String(error) };
  if (typeof error === "string") return { message: truncate(error, 500) };
  if (typeof error === "number" || typeof error === "boolean") return { message: String(error) };

  const name = typeof error?.name === "string" ? truncate(error.name, 120) : undefined;
  const message = typeof error?.message === "string" ? truncate(error.message, 800) : undefined;
  const shortMessage =
    typeof error?.shortMessage === "string" ? truncate(error.shortMessage, 800) : undefined;
  const reason = typeof error?.reason === "string" ? truncate(error.reason, 200) : undefined;

  const codeRaw = error?.code;
  const code: SafeLogValue =
    typeof codeRaw === "string" || typeof codeRaw === "number" || typeof codeRaw === "boolean"
      ? codeRaw
      : null;

  const stack = typeof error?.stack === "string" ? truncate(error.stack, 2000) : undefined;

  return { name, message, shortMessage, code, reason, stack };
};

const getPrimaryErrorCode = (error: any): SafeLogValue | undefined => {
  const candidates = [
    error?.code,
    error?.error?.code,
    error?.info?.error?.code,
    error?.cause?.code,
  ];
  for (const candidate of candidates) {
    if (
      typeof candidate === "string" ||
      typeof candidate === "number" ||
      typeof candidate === "boolean"
    ) {
      return candidate;
    }
  }
  return undefined;
};

const toSafeDebugValue = (value: unknown): SafeLogValue => {
  if (value == null) return null;
  if (typeof value === "string") return truncate(value, 400);
  if (typeof value === "number" || typeof value === "boolean") return value;
  return null;
};

const getNestedOwnValue = (value: unknown, path: string[]): unknown => {
  let current = value;
  for (const segment of path) {
    if (!current || typeof current !== "object") return undefined;
    const obj = current as object;
    if (!Object.getOwnPropertyNames(obj).includes(segment)) return undefined;
    try {
      current = (obj as Record<string, unknown>)[segment];
    } catch {
      return undefined;
    }
  }
  return current;
};

export const summarizeErrorForDev = (error: any): Record<string, SafeLogValue | string[]> => {
  const summary: Record<string, SafeLogValue | string[]> = {
    ...sanitizeErrorForLogging(error),
  };

  if (error && typeof error === "object") {
    summary.rootKeys = Object.getOwnPropertyNames(error).slice(0, 20);
  }

  const interestingPaths = [
    ["data"],
    ["data", "message"],
    ["data", "data"],
    ["error"],
    ["error", "code"],
    ["error", "message"],
    ["error", "data"],
    ["error", "data", "message"],
    ["error", "data", "data"],
    ["info"],
    ["info", "error"],
    ["info", "error", "code"],
    ["info", "error", "message"],
    ["info", "error", "data"],
    ["info", "error", "data", "message"],
    ["info", "error", "data", "data"],
    ["shortMessage"],
  ];

  for (const path of interestingPaths) {
    const value = getNestedOwnValue(error, path);
    const safeValue = toSafeDebugValue(value);
    if (safeValue != null) {
      summary[path.join(".")] = safeValue;
      continue;
    }

    if (value && typeof value === "object") {
      summary[`${path.join(".")}.__keys`] = Object.getOwnPropertyNames(value).slice(0, 20);
    }
  }

  return summary;
};

export const formatErrorSummaryForDev = (error: any): string => {
  try {
    return JSON.stringify(summarizeErrorForDev(error), null, 2);
  } catch {
    return JSON.stringify(sanitizeErrorForLogging(error), null, 2);
  }
};

// Contract selector -> error name
export const ERROR_SELECTOR_MAP: Record<string, string> = {
  "0x30116425": "DeploymentFailed",
  "0x1a4b1b63": "ArchiveAlreadySet",
  "0x8545827a": "ArchiveNotSet",
  "0xf83b295e": "InvalidArchive",
  "0xc236eff4": "ArchiveBindingMismatch",
  "0xca773707": "InvalidArchiveAddress",
  "0xbd593a67": "RecordIndexOutOfRange",
  "0x1f442cd1": "ArchiveNotActive",
  "0x30ccdca1": "InvalidSchemaId",
  "0x94e00e4e": "StoryAlreadyInitialized",
  "0xb5dd8eec": "InvalidStoryAuthor",
  "0x2190c4b9": "PayloadHashMismatch",
  "0xb54d2efa": "StoryHeadMismatch",
  "0xbc80e3d2": "StoryIndexMismatch",
  // DeepFamily contract errors (keccak256 selector first 4 bytes)
  "0xe5d242ed": "InvalidPersonHash",
  "0x1f9510eb": "InvalidFatherVersionIndex",
  "0x782ce69f": "InvalidMotherVersionIndex",
  "0xdd4272d0": "InvalidVersionIndex",
  "0xbf12b9de": "InvalidFullName",
  "0xbf5672c6": "InvalidTagLength",
  "0xce303472": "InvalidBirthPlace",
  "0x37698471": "InvalidDeathPlace",
  "0x0a0a261c": "InvalidDeathMonth",
  "0x8d177e83": "InvalidDeathDay",
  "0x918a2912": "InvalidBirthMonth",
  "0x27aafdf4": "InvalidBirthDay",
  "0xf8e2f35b": "InvalidBirthYear",
  "0xf283c519": "InvalidStory",
  "0x249279e4": "InvalidBirthCutoff",
  "0x4c14bcd5": "InvalidDisclosure",
  "0x7de5fcfe": "InvalidNickname",
  "0x887c917a": "InvalidAvatar",
  "0x0c420294": "InvalidAvatarData",
  "0x076490f6": "InvalidZKProof",
  "0x09bde339": "InvalidProof",
  "0x10c40e8c": "InvalidVerifierAddress",
  "0x1c449cf3": "InvalidDeepFamilyAddress",
  "0x5bb5c7d1": "InvalidGovernanceDelay",
  "0x49b8423a": "InvalidGovernanceMultisig",
  "0x666b4c14": "InvalidTreasuryToken",
  "0x7ed64517": "InvalidTreasuryRecipient",
  "0x98dce1a9": "VerifierRouteNotSet",
  "0x2c90aac2": "VerifierRouteAlreadySet",
  "0x3c3397a6": "InvalidCircuitId",
  "0xc5556b05": "UnsupportedProofEncoding",
  "0x67610d0b": "MalformedProofData",
  "0xdd90c870": "UnsupportedPurpose",
  "0x385a24cc": "VerifierNotConfigured",
  "0x2872d6ce": "DuplicateVersion",
  "0x91cecad6": "InvalidIdentitySuite",
  "0x1ffb7a6a": "InvalidStoryContent",
  "0x5c427cd9": "UnauthorizedCaller",
  "0x5e7407c2": "InvalidPayloadLength",
  "0x6f7854ef": "StoreFailed",
  "0x349cbe19": "InvalidTrustedEndorser",
  "0x25f05b56": "TrustedEndorserAlreadyAdded",
  "0x6580f338": "TrustedEndorserNotFound",
  "0xcf3aa521": "MustBeTrustedEndorserManager",
  "0xf0d7613e": "MustEndorseVersionFirst",
  "0xbeb76f86": "InvalidEndorsementToken",
  "0xa8fece9f": "InvalidPinnedToken",
  "0x6dfcc650": "SafeCastOverflowedUintDowncast",
  "0xbd8cc731": "CallerMismatch",
  "0x591c8367": "InvalidParentHash",
  "0x0e745b7a": "MustBeAdult",
  "0x9865d99a": "TokenContractNotSet",
  "0x9996b315": "AddressEmptyCode",
  "0x4c9c8ce3": "ERC1967InvalidImplementation",
  "0xb398979f": "ERC1967NonPayable",
  "0xd6bda275": "FailedCall",
  "0xf92ee8a9": "InvalidInitialization",
  "0xd7e6bcf8": "NotInitializing",
  "0xe07c8dba": "UUPSUnauthorizedCallContext",
  "0xaa1d49a4": "UUPSUnsupportedProxiableUUID",
  "0x7e273289": "ERC721NonexistentToken",
  "0x59171fc1": "ERC721EnumerableForbiddenBatchMint",
  "0x64283d7b": "ERC721IncorrectOwner",
  "0x177e802f": "ERC721InsufficientApproval",
  "0xa9fbf51f": "ERC721InvalidApprover",
  "0x5b08ba18": "ERC721InvalidOperator",
  "0x89c62b64": "ERC721InvalidOwner",
  "0x64a0ae92": "ERC721InvalidReceiver",
  "0x73c6ac6e": "ERC721InvalidSender",
  "0xa57d13dc": "ERC721OutOfBoundsIndex",
  "0x1e4fbdf7": "OwnableInvalidOwner",
  "0x118cdaa7": "OwnableUnauthorizedAccount",
  "0x3ee5aeb5": "ReentrancyGuardReentrantCall",
  "0xc7788e85": "EndorsementFeeChanged",
  "0xbb43d2ee": "EndorsementFeeTransferFailed",
  "0x499fddb1": "ProtocolFeeTooHigh",
  "0x54d92fcb": "AlreadyEndorsed",
  "0x175f16a1": "NotEndorsed",
  "0xe5cccd95": "EndorsementTargetChanged",
  "0xc9e9ce40": "PageSizeExceedsLimit",
  "0x0b5eaff4": "InvalidBatchResult",
  "0x7862e959": "InvalidBatchSize",
  "0x7f0c6b24": "InvalidStoryPage",
  "0x28926207": "DirectNativeCurrencyNotAccepted",
  "0x1fcb6b91": "StoryAlreadySealed",
  "0xfb8cd7ea": "StoryNotFound",
  "0xdaffd8a5": "MustBeNFTHolder",
  "0x081f37d2": "OnlyDeepFamilyContract",
  "0x39617acd": "InvalidDeepFamilyContract",
  "0xf66efc2d": "InvalidTokenBinding",
  "0x11e28457": "InvalidRecordCount",
  "0xd92e233d": "ZeroAddress",
  "0x0dc149f0": "AlreadyInitialized",
  "0x87138d5c": "NotInitialized",
  "0xfb8f41b2": "ERC20InsufficientAllowance",
  "0xe450d38c": "ERC20InsufficientBalance",
  "0x30cd7471": "NotOwner",
  "0x101f817a": "AlreadyApproved",
  "0xdb5e659b": "TransactionAlreadyExecuted",
  "0xbf961a28": "TransactionFailed",
  "0x2bb90463": "InvalidLineageIndex",
  "0x8acc5b4c": "LineageIndexAlreadySet",
  "0xdeb71313": "LineageIndexNotSet",
  "0x48a589b5": "InvalidTreeId",
  "0x494a639d": "TreeCapacityExceeded",
  "0x7d1d036f": "InvalidLeafIndex",
  "0x75ef2204": "InvalidSnapshotPage",
  "0x277cd960": "IdentityCommitmentMismatch",
  "0x368ae4c8": "UnknownPerson",
  "0x8da6a6a4": "UnknownVersion",
  "0x1355713d": "EndorsementNotIndexed",
  "0x32c967da": "InvalidConstructorAddress",
  "0x2c5211c6": "InvalidAmount",
  "0x9c8d2cd2": "InvalidRecipient",
  "0x75bf2941": "UnknownLineageRoot",
  "0x1b752475": "InvalidPoolVerifier",
  "0x9d511603": "InvalidActionData",
  "0x3ae4ed6b": "InvalidFieldElement",
  "0x989a539a": "InvalidCiphertext",
  "0xe43a58fa": "DuplicateCommitment",
  "0xb115d857": "NullifierAlreadySpent",
  "0xd361a7b2": "UnknownNoteRoot",
  "0x1221b97b": "InvalidClaimTime",
  "0xd5543840": "UnexpectedTokenTransfer",
  "0xe0aeda7d": "UnexpectedNativeValue",
  "0xf4b3b1bc": "NativeTransferFailed",
  "0x3a23d825": "InsufficientCollateral",
  "0xc1ab6dc1": "InvalidToken",
  "0x17c66763": "InvalidNativePool",
  "0x859602dc": "TokenCallbackFailed",
  "0xaf82a072": "ReceiverRejected",
  "0x67408fc4": "ReceiptRejected",
  "0x1a13647c": "MissingFunding",
  "0xbaa3de5f": "InvalidVerifier",
  "0xc118edde": "StaleCounterRoot",
  "0xdae1701d": "StaleAuthorizationCounter",
  "0xcbdd80b3": "AuthorizationPathCollision",
  "0x2a57bb27": "InvalidCounterIncrement",
  "0x9508f1f2": "AuthorizationAlreadyUsed",
  "0xdfb5c221": "InvalidCounterProof",
  "0x8f21ef34": "UnknownCheckpoint",
  "0xd8361554": "InvalidStateTime",
  "0x3324dbb8": "CheckpointExpired",
  "0xd871e796": "InvalidLetterConfiguration",
  "0x52a9d132": "InvalidLetterField",
  "0xddf3a72b": "ExpiredReceiveCode",
  "0x4066b8d6": "MessageAlreadyRegistered",
  "0x5aa44b79": "InvalidLetterProof",
  "0xa54f8e27": "PublicInputNotInField",
  "0x7fcdd1f4": "ProofInvalid",
  "0xa3a93fee": "CommitmentInvalid",
  "0x3dec5443": "InvalidReceiveAction",
  "0xce51c0ab": "InvalidReceiveAuthorization",
  "0xbd036a5e": "InvalidReceiveProof",
  "0x08c379a0": "Error",
};

// Human-friendly defaults (English) for both contract and generic errors
export const REASON_FRIENDLY_MAP: Record<string, string> = {
  InvalidPersonHash: "Person hash is invalid for the provided inputs.",
  InvalidFatherVersionIndex: "Father version index is invalid or missing.",
  InvalidMotherVersionIndex: "Mother version index is invalid or missing.",
  InvalidVersionIndex: "Version index is invalid.",
  InvalidFullName: "Full name does not meet format requirements.",
  InvalidTagLength: "Tag is too long.",
  InvalidBirthPlace: "Birth place is invalid.",
  InvalidDeathPlace: "Death place is invalid.",
  InvalidDeathMonth: "Death month is invalid.",
  InvalidDeathDay: "Death day is invalid.",
  InvalidBirthMonth: "Birth month is invalid.",
  InvalidBirthDay: "Birth day is invalid.",
  InvalidBirthYear: "Birth year is invalid.",
  InvalidStory: "Story content is invalid.",
  InvalidBirthCutoff: "Refresh the chain date and generate a new mint proof.",
  InvalidDisclosure: "The submitted fields do not match the disclosure selection.",
  InvalidNickname: "Use a valid nickname of up to 128 UTF-8 bytes.",
  InvalidAvatar: "Choose a 256 × 256 JPEG of at most 16 KiB.",
  InvalidAvatarData: "The stored avatar failed its integrity check.",
  InvalidZKProof: "Zero-knowledge proof failed verification.",
  InvalidVerifierAddress: "Verifier contract address is invalid.",
  InvalidDeepFamilyAddress: "DeepFamily contract address is invalid.",
  InvalidGovernanceDelay: "Governance delay is invalid.",
  InvalidGovernanceMultisig: "Governance multisig address is invalid.",
  InvalidTreasuryToken: "Treasury token contract is invalid.",
  InvalidTreasuryRecipient: "Treasury recipient address is invalid.",
  VerifierRouteNotSet: "Verifier contract is not configured.",
  VerifierRouteAlreadySet: "Verifier route is already configured and cannot be replaced.",
  InvalidCircuitId: "Circuit identifier is invalid.",
  UnsupportedProofEncoding: "Proof encoding is not supported.",
  MalformedProofData: "Proof data is malformed.",
  UnsupportedPurpose: "Proof purpose is not supported by the verifier.",
  VerifierNotConfigured: "Proof verification is not configured for this operation.",
  DuplicateVersion: "This relationship is already registered.",
  InvalidIdentitySuite: "Identity protocol number is invalid.",
  InvalidStoryContent: "Archived story content failed integrity validation.",
  UnauthorizedCaller: "Current contract is not authorized to write to the archive.",
  InvalidPayloadLength: "Archive payload length is invalid.",
  StoreFailed: "The archive write failed.",
  InvalidTrustedEndorser: "Recommended source account is invalid.",
  TrustedEndorserAlreadyAdded: "Recommended source account has already been added.",
  TrustedEndorserNotFound: "Recommended source account is not in this version list.",
  MustBeTrustedEndorserManager:
    "Only the version contributor can update recommended sources.",
  MustEndorseVersionFirst: "You must endorse a version before this action.",
  InvalidEndorsementToken: "Choose an NFT that belongs to this version.",
  InvalidPinnedToken: "Choose an NFT that belongs to this version.",
  SafeCastOverflowedUintDowncast: "This value exceeds the contract's supported range.",
  CallerMismatch: "Caller address does not match proof submitter.",
  InvalidParentHash: "Parent hash is invalid.",
  MustBeAdult: "The person must be an adult to proceed.",
  TokenContractNotSet: "Token contract is not configured.",
  ERC721NonexistentToken: "Token ID does not exist.",
  ERC721EnumerableForbiddenBatchMint: "Batch minting is not supported by this NFT contract.",
  ERC721IncorrectOwner: "NFT owner does not match the expected owner.",
  ERC721InsufficientApproval: "NFT approval is insufficient for this action.",
  ERC721InvalidApprover: "NFT approver address is invalid.",
  ERC721InvalidOperator: "NFT operator address is invalid.",
  ERC721InvalidOwner: "NFT owner address is invalid.",
  ERC721InvalidReceiver: "NFT receiver address is invalid.",
  ERC721InvalidSender: "NFT sender address is invalid.",
  ERC721OutOfBoundsIndex: "NFT index is out of bounds.",
  OwnableInvalidOwner: "Owner address is invalid.",
  OwnableUnauthorizedAccount: "Current wallet is not authorized for this owner-only action.",
  ReentrancyGuardReentrantCall: "Contract rejected a reentrant call.",
  InvalidTokenId: "Token ID is invalid.",
  EndorsementFeeChanged: "The endorsement fee changed. Refresh the quote and confirm again.",
  EndorsementFeeTransferFailed: "Endorsement fee transfer failed.",
  ProtocolFeeTooHigh: "Protocol fee exceeds allowed limit.",
  AlreadyEndorsed: "Already endorsed this version.",
  NotEndorsed: "This version is not endorsed.",
  EndorsementTargetChanged: "The current endorsement changed. Reopen this dialog to refresh it.",
  PageSizeExceedsLimit: "Page size exceeds limit.",
  InvalidBatchResult: "The reader returned incomplete data.",
  InvalidBatchSize: "The request exceeds the batch limit.",
  InvalidStoryPage: "The requested range of story records is invalid.",
  DirectNativeCurrencyNotAccepted: "Direct native currency transfers are not accepted.",
  StoryAlreadySealed: "Story has already been sealed.",
  StoryAlreadyInitialized: "The mint biography has already been initialized.",
  InvalidStoryAuthor: "The mint biography author is invalid.",
  RecordIndexOutOfRange: "Story record index out of range.",
  PayloadHashMismatch: "Story record payload hash mismatch.",
  StoryNotFound: "Story not found.",
  MustBeNFTHolder: "NFT holder permission required for this action.",
  OnlyDeepFamilyContract: "Only the DeepFamily contract can call this token function.",
  ZeroAddress: "Address cannot be zero.",
  AlreadyInitialized: "Contract has already been initialized.",
  NotInitialized: "Contract has not been initialized.",
  NotOwner: "Current wallet is not an owner of this multisig.",
  AlreadyApproved: "Current wallet has already approved this multisig transaction.",
  TransactionAlreadyExecuted: "This multisig transaction has already been executed.",
  TransactionFailed: "Multisig transaction execution failed.",
  InvalidLineageIndex: "Lineage index contract is invalid.",
  LineageIndexAlreadySet: "Lineage index is already configured and cannot be replaced.",
  LineageIndexNotSet: "Lineage index is not configured.",
  InvalidTreeId: "Lineage tree identifier is invalid.",
  TreeCapacityExceeded: "Lineage tree has reached its maximum leaf capacity.",
  InvalidLeafIndex: "Lineage leaf index is invalid.",
  InvalidSnapshotPage: "The public state page range is invalid.",
  IdentityCommitmentMismatch: "Identity commitment does not match the person hash.",
  UnknownPerson: "The lineage index has no record of this person.",
  UnknownVersion: "The lineage index has no record of this version.",
  EndorsementNotIndexed: "The lineage index has no record of this endorsement.",
  InvalidConstructorAddress: "A constructor address is invalid.",
  InvalidAmount:
    "Amounts must be greater than zero, and the per-period amount must fit the contract limit.",
  InvalidRecipient: "Recipient address is invalid.",
  UnexpectedTokenTransfer: "The token's actual transfer amount differs from the requested amount.",
  UnexpectedNativeValue: "The transaction value must equal the native deposit amount.",
  NativeTransferFailed: "The recipient could not accept the native payment. No funds were spent.",
  InsufficientCollateral: "The pool's actual asset balance is below its note liabilities.",
  InvalidToken: "The token address must be a nonzero contract address.",
  InvalidNativePool: "The native pool does not match the factory's fixed configuration.",
  TokenCallbackFailed: "The token callback failed.",
  ReceiverRejected: "The recipient refused the payment.",
  ReceiptRejected: "The recipient declined the NFT.",
  MissingFunding: "A positive native currency amount is required.",
  UnknownLineageRoot:
    "The proof used lineage records that are too old or unknown. Search again and retry.",
  UnknownNoteRoot: "The private note proof used an unknown pool root. Refresh the pool and retry.",
  InvalidClaimTime: "The private proof timestamp expired. Generate a new proof and retry.",
  NullifierAlreadySpent: "This private note or claim period was already used.",
  StaleCounterRoot: "Authorization state changed. Refresh and generate a new proof.",
  StaleAuthorizationCounter: "This identity’s authorization counter changed. Refresh and prepare the update again.",
  AuthorizationPathCollision: "The current authorization tree cannot represent this update.",
  InvalidCounterIncrement: "The authorization counter update is invalid.",
  AuthorizationAlreadyUsed: "This authorization update was already submitted.",
  InvalidCounterProof: "The authorization update proof failed verification.",
  UnknownCheckpoint: "The selected authorization state is unavailable. Refresh and retry.",
  InvalidStateTime: "The authorization state time is invalid. Refresh and retry.",
  CheckpointExpired: "The authorization state expired. Refresh and generate a new proof.",
  InvalidLetterConfiguration: "Private letter delivery is not configured for this deployment.",
  InvalidLetterField: "The private letter data is invalid. Prepare the letter again.",
  ExpiredReceiveCode: "The receive code has expired. Request a new code.",
  MessageAlreadyRegistered: "This letter has already been registered.",
  InvalidLetterProof: "The private letter proof failed verification.",
  PublicInputNotInField: "The proof contains an invalid public value. Generate a new proof.",
  ProofInvalid: "The proof failed verification. Generate a new proof.",
  CommitmentInvalid: "The proof commitment failed verification. Generate a new proof.",
  InvalidReceiveAction: "This receiving operation is not supported.",
  InvalidReceiveAuthorization: "The receive code authorization is invalid. Request current material and prepare again.",
  InvalidReceiveProof: "The receiving proof failed verification. Prepare it again with valid receiving material.",
  Error: "Contract reverted.",
  rejected: "Transaction was cancelled by user.",
  EVM_PANIC: "Contract execution hit a Solidity panic.",
  WALLET_POPUP_TIMEOUT:
    "Wallet confirmation timed out. Please try again and make sure to confirm in the wallet popup.",
  REPLACEMENT_UNDERPRICED:
    "There is a pending transaction with the same nonce. Please raise gas price/priority fee or wait.",
  LOCAL_NONCE_TOO_HIGH:
    "The wallet nonce is ahead of the local chain. Clear activity and nonce data for this network, then retry. In MetaMask: Settings → Developer tools → Delete activity and nonce data.",
  NONCE_TOO_HIGH:
    "The wallet nonce is ahead of the chain. Check earlier pending transactions before retrying.",
  LOCAL_NONCE_TOO_LOW:
    "The wallet reused a transaction nonce already consumed on the local chain. Refresh the page and retry.",
  NONCE_EXPIRED:
    "This transaction nonce has already been used. Check the previous transaction result before retrying.",
  GAS_ERROR: "Gas limit or price too low. Please increase gas and retry.",
  OUT_OF_GAS: "Transaction ran out of gas during execution.",
  INSUFFICIENT_FUNDS: "Insufficient balance to cover gas fees.",
  INSUFFICIENT_DEEP_BALANCE: "Insufficient DEEP token balance for endorsement.",
  ENDORSEMENT_FEE_UNAVAILABLE: "Load the endorsement fee before endorsing.",
  ENDORSEMENT_FEE_CHANGED: "The endorsement fee changed. Review the updated fee before endorsing again.",
  NETWORK_ERROR: "Network error. Please check your connection.",
  USER_REJECTED: "Transaction was cancelled by user.",
  WALLET_NOT_CONNECTED: "Please connect your wallet.",
  WALLET_UNAUTHORIZED: "The wallet has not authorized this account or request. Unlock your wallet and reconnect this site with the account shown on this page, then try again.",
  WALLET_METHOD_UNSUPPORTED: "Wallet does not support this request.",
  WALLET_DISCONNECTED: "Wallet is disconnected. Please reconnect your wallet.",
  WALLET_CHAIN_DISCONNECTED: "Wallet is not connected to the requested network.",
  WALLET_CHAIN_NOT_ADDED: "This network is not added to your wallet.",
  ADD_VERSION_SCOPE_CHANGED:
    "The wallet, network, DeepFamily proxy, or Reader changed. Re-enter the identity passphrases and build a new Add Version package.",
  TRANSACTION_RECEIPT_READER_UNAVAILABLE:
    "A receipt provider is required to reconcile the submitted Add Version transaction.",
  TRANSACTION_RECEIPT_PENDING:
    "The submitted Add Version transaction is still pending. Retry without rebuilding the package.",
  TRANSACTION_RECONCILIATION_MISMATCH:
    "The transaction receipt does not match the frozen Add Version package.",
  TRANSACTION_REPLACED_CANCELLED:
    "The Add Version transaction was cancelled by a nonce replacement.",
  TRANSACTION_REPLACEMENT_CANCELLED:
    "The transaction was cancelled or replaced by another call. Check its result before submitting again.",
  TRANSACTION_REPLACEMENT_MISMATCH:
    "The replacement transaction differs from the frozen Add Version package and was rejected.",
  WALLET_REQUEST_PENDING:
    "Wallet has a pending request. Open your wallet to confirm or cancel it, then try again.",
  CALL_EXCEPTION: "Contract validation failed. Please check input data.",
  ERC20InsufficientAllowance: "Allowance insufficient. Please re-approve the token allowance.",
  ERC20InsufficientBalance: "Insufficient token balance for this transaction.",
};

const RETRYABLE_REASONS = new Set([
  "USER_REJECTED",
  "WALLET_POPUP_TIMEOUT",
  "WALLET_REQUEST_PENDING",
  "NETWORK_ERROR",
  "WALLET_UNAUTHORIZED",
  "WALLET_DISCONNECTED",
  "WALLET_CHAIN_DISCONNECTED",
  "WALLET_CHAIN_NOT_ADDED",
  "REPLACEMENT_UNDERPRICED",
  "GAS_ERROR",
]);

const normalizeReason = (val?: string) => {
  if (!val) return undefined;
  const reason = val.trim();
  // ethers uses this placeholder when a call reverts without data. It is not a
  // contract error name; treating it as one falls back to the full RPC payload.
  if (/^require\(false\)$/i.test(reason)) return undefined;
  return reason.replace(/\(\)$/, "");
};

const getKnownReasonFromErrorCode = (error: any): string | undefined => {
  const canonical = getChainErrorDetails(error);
  const code = canonical.category === "wallet" || canonical.category === "cancelled"
    ? canonical.code : getPrimaryErrorCode(error);
  if (code === "CHAIN_WALLET_UNAVAILABLE") return "WALLET_NOT_CONNECTED";
  if (code === -32002) return "WALLET_REQUEST_PENDING";
  if (code === 4001 || code === "ACTION_REJECTED") return "USER_REJECTED";
  if (code === 4100) return "WALLET_UNAUTHORIZED";
  if (code === 4200) return "WALLET_METHOD_UNSUPPORTED";
  if (code === 4900) return "WALLET_DISCONNECTED";
  if (code === 4901) return "WALLET_CHAIN_DISCONNECTED";
  if (code === 4902) return "WALLET_CHAIN_NOT_ADDED";
  if (typeof code !== "string") return undefined;

  const normalized = normalizeReason(code);
  if (!normalized) return undefined;
  if (normalized === "UserRejected" || normalized === "UserRejectedRequestError") {
    return "USER_REJECTED";
  }
  if (REASON_FRIENDLY_MAP[normalized]) return normalized;
  return undefined;
};

const isRetryableReason = (reason?: string) => Boolean(reason && RETRYABLE_REASONS.has(reason));

const collectNestedStrings = (value: unknown): string[] => {
  const out = new Set<string>();
  const seen = new WeakSet<object>();

  const visit = (current: unknown, depth: number) => {
    if (out.size >= MAX_NESTED_STRING_COUNT || depth > MAX_NESTED_DEPTH) return;

    if (typeof current === "string") {
      const trimmed = current.trim();
      if (trimmed) out.add(truncate(trimmed, MAX_COLLECTED_STRING_LENGTH));
      return;
    }
    if (!current || typeof current !== "object") return;
    if (seen.has(current as object)) return;
    seen.add(current as object);

    if (Array.isArray(current)) {
      for (const item of current.slice(0, MAX_OBJECT_KEYS_PER_LEVEL)) {
        visit(item, depth + 1);
        if (out.size >= MAX_NESTED_STRING_COUNT) break;
      }
      return;
    }

    for (const key of Object.getOwnPropertyNames(current).slice(0, MAX_OBJECT_KEYS_PER_LEVEL)) {
      try {
        visit((current as Record<string, unknown>)[key], depth + 1);
      } catch {}
      if (out.size >= MAX_NESTED_STRING_COUNT) break;
    }
  };

  visit(value, 0);
  return [...out];
};

const collectNestedHexData = (value: unknown): string[] =>
  collectNestedStrings(value).filter((item) => /^0x[0-9a-fA-F]{8,}/.test(item));

const parseHexWord = (word: string): number | null => {
  if (!/^[0-9a-fA-F]{64}$/.test(word)) return null;
  try {
    const value = BigInt(`0x${word}`);
    if (value > BigInt(Number.MAX_SAFE_INTEGER)) return null;
    return Number(value);
  } catch {
    return null;
  }
};

const decodeUtf8Hex = (hex: string): string | null => {
  if (!hex || hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hex)) return null;
  try {
    const bytes = new Uint8Array(hex.length / 2);
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    }
    const decoded = new TextDecoder().decode(bytes).trim();
    return decoded || null;
  } catch {
    return null;
  }
};

const decodeStandardRevertData = (data: string): string | undefined => {
  const normalized = data.toLowerCase();
  if (normalized.startsWith(STANDARD_PANIC_SELECTOR)) return "EVM_PANIC";
  if (!normalized.startsWith(STANDARD_ERROR_SELECTOR)) return undefined;

  const payload = data.slice(10);
  if (payload.length < 128) return undefined;

  const offsetBytes = parseHexWord(payload.slice(0, 64));
  if (offsetBytes == null) return undefined;

  const lengthOffset = offsetBytes * 2;
  const lengthBytes = parseHexWord(payload.slice(lengthOffset, lengthOffset + 64));
  if (lengthBytes == null) return undefined;

  const textOffset = lengthOffset + 64;
  if (payload.length < textOffset + lengthBytes * 2) return undefined;

  const textHex = payload.slice(textOffset, textOffset + lengthBytes * 2);
  return decodeUtf8Hex(textHex) ?? undefined;
};

const extractCustomErrorNameFromMessage = (msg?: string): string | undefined => {
  if (!msg) return undefined;

  const customPatterns = [
    /reverted with custom error '([A-Za-z_]\w*)\(/,
    /execution reverted(?::)?\s*([A-Za-z_]\w*)\(\)/i,
    /execution reverted(?::)?\s*([A-Za-z_]\w*)$/i,
  ];

  for (const pattern of customPatterns) {
    const match = msg.match(pattern);
    if (match?.[1]) return normalizeReason(match[1]);
  }

  return undefined;
};

const extractSelectorReason = (value: unknown): string | undefined => {
  for (const data of collectNestedHexData(value)) {
    const standardReason = decodeStandardRevertData(data);
    if (standardReason) return normalizeReason(standardReason);

    const selector = data.slice(0, 10);
    if (ERROR_SELECTOR_MAP[selector]) return ERROR_SELECTOR_MAP[selector];
  }
  return undefined;
};

const extractReasonFromMessages = (value: unknown): string | undefined => {
  for (const msg of collectNestedStrings(value)) {
    const customErrorName = extractCustomErrorNameFromMessage(msg);
    if (customErrorName) return customErrorName;
  }
  return undefined;
};

export const resolveErrorReason = (error: any): string | undefined => {
  // ethers supplies reason="rejected" for denied wallet requests. The explicit
  // provider code is more precise than that generic reason or a cached decode.
  const canonical = getChainErrorDetails(error);
  if (canonical.category === "cancelled" && (canonical.code === "ACTION_REJECTED" || canonical.code === 4001 || canonical.code === "4001"))
    return "USER_REJECTED";
  const code = getPrimaryErrorCode(error);
  if (code === "ACTION_REJECTED" || code === 4001) return "USER_REJECTED";

  const cachedReason = normalizeReason(error?.__dfDecodedReason);
  if (cachedReason) return cachedReason;

  const directReasonCandidates = [
    error?.reason,
    error?.data?.reason,
    error?.error?.reason,
    error?.info?.error?.reason,
  ];
  for (const candidate of directReasonCandidates) {
    const normalized = normalizeReason(candidate);
    if (normalized) return normalized;
  }

  const typedReason = normalizeReason(error?.type);
  if (typedReason && REASON_FRIENDLY_MAP[typedReason]) return typedReason;

  const selectorReason = extractSelectorReason(error);
  if (selectorReason) return selectorReason;

  const messageReason = extractReasonFromMessages(error);
  if (messageReason) return messageReason;

  const msg = collectNestedStrings(error).join("\n");
  const codeReason = getKnownReasonFromErrorCode(error);

  if (
    error?.code === "ACTION_REJECTED" ||
    error?.code === 4001 ||
    /user (rejected|denied)/i.test(msg) ||
    /UserRejected/i.test(msg)
  ) {
    return "USER_REJECTED";
  }

  if (/connect your wallet|no wallet connected/i.test(msg)) {
    return "WALLET_NOT_CONNECTED";
  }

  if (/invalidtokenid|invalid token id/i.test(msg)) {
    return "InvalidTokenId";
  }

  if (/nonexistent token|query for nonexistent token|token does not exist/i.test(msg)) {
    return "ERC721NonexistentToken";
  }

  if (codeReason === "WALLET_REQUEST_PENDING" || /request (?:is )?already pending/i.test(msg)) {
    return "WALLET_REQUEST_PENDING";
  }

  if (
    error?.code === "NONCE_EXPIRED" ||
    /\bnonce too low\b|nonce has already been used/i.test(msg)
  ) {
    return /\b0x7a69\b|automining/i.test(msg) ? "LOCAL_NONCE_TOO_LOW" : "NONCE_EXPIRED";
  }

  if (codeReason && codeReason !== "CALL_EXCEPTION") {
    return codeReason;
  }

  if (/\bnonce too high\b/i.test(msg)) {
    return /\b0x7a69\b|automining/i.test(msg) ? "LOCAL_NONCE_TOO_HIGH" : "NONCE_TOO_HIGH";
  }

  if (error?.code === "REPLACEMENT_UNDERPRICED" || /replacement fee too low/i.test(msg)) {
    return "REPLACEMENT_UNDERPRICED";
  }

  if (/out of gas/i.test(msg)) {
    return "OUT_OF_GAS";
  }

  if (
    error?.code === "UNPREDICTABLE_GAS_LIMIT" ||
    /cannot estimate gas|gas required exceeds allowance|intrinsic gas too low|gas limit|gas price/i.test(
      msg,
    )
  ) {
    return "GAS_ERROR";
  }

  if (/insufficient allowance|ERC20InsufficientAllowance/i.test(msg))
    return "ERC20InsufficientAllowance";
  if (/ERC20InsufficientBalance/i.test(msg)) return "ERC20InsufficientBalance";
  if (/insufficient funds/i.test(msg)) return "INSUFFICIENT_FUNDS";

  if (error?.code === "NETWORK_ERROR" || /network/i.test(msg)) {
    return "NETWORK_ERROR";
  }

  if (/WALLET_POPUP_TIMEOUT/i.test(msg)) {
    return "WALLET_POPUP_TIMEOUT";
  }

  if (error?.code === "CALL_EXCEPTION") {
    return "CALL_EXCEPTION";
  }

  if (codeReason) return codeReason;

  return undefined;
};

// Derive a readable message from various error fields (fallback when no reason)
export const deriveReadableError = (err: any): string | null => {
  const unwrap = (msg: unknown) => (typeof msg === "string" ? msg.trim() : "");
  const candidates: Array<string | undefined> = [
    err?.parsedMessage,
    err?.shortMessage,
    err?.reason,
    err?.data?.message,
    err?.error?.message,
    err?.info?.error?.message,
    err?.message,
  ];

  for (const msg of candidates) {
    const cleaned = unwrap(msg);
    if (cleaned) return cleaned;
  }

  const errorName =
    err?.customError || err?.errorName || err?.data?.errorName || err?.info?.error?.name;
  const errorArgs = err?.data?.errorArgs || err?.errorArgs;
  if (errorName) {
    const argsStr = Array.isArray(errorArgs) ? `(${errorArgs.join(", ")})` : "";
    return `${errorName}${argsStr}`;
  }

  const code = err?.code || err?.error?.code || err?.info?.error?.code;
  if (code) return `Error code: ${code}`;

  return null;
};

export const ARCHIVE_VALIDATION_FAILED = "ARCHIVE_VALIDATION_FAILED";
/** The writer closed an archive fee preview; nothing reached the wallet. */
export const ARCHIVE_PREVIEW_REJECTED = "ARCHIVE_PREVIEW_REJECTED";

export const isArchivePreviewRejected = (error: any): boolean =>
  error?.code === ARCHIVE_PREVIEW_REJECTED;

/**
 * Archive services throw English messages, for logs and tests, and name the
 * locale string the writer should read instead in `error.i18n`. An error
 * without one is shown as it was thrown.
 */
const translateArchiveError = (error: any, fallback: string, t: TFunction): string => {
  const i18n = error?.i18n;
  if (!i18n || typeof i18n.key !== "string") return fallback;
  const translate = t as unknown as (
    key: string,
    defaultValue: string,
    options?: object,
  ) => unknown;
  const guidance =
    typeof i18n.guidanceKey === "string" ? translate(i18n.guidanceKey, "") : undefined;
  const translated = translate(i18n.key, fallback, {
    ...i18n.params,
    ...(typeof guidance === "string" && guidance ? { guidance } : {}),
  });
  return typeof translated === "string" && translated ? translated : fallback;
};

const resolveFriendlyPresentation = (error: any, t: TFunction): FriendlyError => {
  const canonical = getChainErrorDetails(error);
  if (canonical.code === "CHAIN_WALLET_SCOPE_CHANGED") {
    const message = t("archive.errors.walletScopeChanged", "Wallet network or account changed; review the transaction again.");
    return { type: "CHAIN_WALLET_SCOPE_CHANGED", reason: "CHAIN_WALLET_SCOPE_CHANGED",
      code: canonical.code, message, details: message, retryable: false };
  }
  // Capacity guidance is already a user-facing validation result. Words such
  // as "network" or "gas" must not replace it with a generic RPC error.
  if (error?.code === ARCHIVE_VALIDATION_FAILED || error?.code === ARCHIVE_PREVIEW_REJECTED) {
    const message = truncate(
      translateArchiveError(
        error,
        error.message || deriveReadableError(error) || "Archive validation failed",
        t,
      ),
      MAX_ERROR_DETAILS_LENGTH,
    );
    return {
      type: "VALIDATION_ERROR",
      message,
      details: message,
      reason: error.code,
      code: error.code,
      retryable: false,
    };
  }
  const reason = resolveErrorReason(error);
  const humanMessage = error?.humanMessage || error?.message;
  const derivedRaw = deriveReadableError(error);
  const code = getPrimaryErrorCode(error);

  if (reason) {
    const fallback = REASON_FRIENDLY_MAP[reason] || humanMessage || "Transaction failed.";
    const translated = t(`errors.contractError.${reason}`, fallback);
    const friendly = typeof translated === "string" ? translated : fallback;
    const walletMethod = reason === "WALLET_UNAUTHORIZED" ? getWalletRpcMethod(error) : undefined;
    return {
      type: reason,
      message: friendly,
      details: walletMethod
        ? `${t("errors.walletRequest", "Wallet request")}: ${walletMethod}`
        : friendly,
      reason,
      code,
      retryable: isRetryableReason(reason),
    };
  }

  const unknown = t("errors.unknown", "Submission failed. Please retry or check your input.");
  const fallbackUnknown =
    typeof unknown === "string" ? unknown : "Submission failed. Please retry or check your input.";
  const details =
    typeof error?.details === "string"
      ? error.details
      : String(error?.details ?? derivedRaw ?? error?.message ?? fallbackUnknown);
  const safeDetails = truncate(details, MAX_ERROR_DETAILS_LENGTH);

  return {
    type: error?.type || "UNKNOWN_ERROR",
    message: fallbackUnknown,
    details: safeDetails,
    code,
    retryable: false,
  };
};

// Attempt to extract a revert reason/custom error from a contract error object
export const extractRevertReason = (
  contract: { interface?: any } | null,
  rawError: any,
): string | null => {
  if (!rawError) return null;
  if (rawError.__dfDecodedReason) return rawError.__dfDecodedReason;

  const directReason =
    rawError?.reason ??
    rawError?.data?.reason ??
    rawError?.error?.reason ??
    rawError?.info?.error?.reason;
  if (directReason) return normalizeReason(directReason) ?? directReason;

  for (const data of collectNestedHexData(rawError)) {
    const standardReason = decodeStandardRevertData(data);
    if (standardReason) return normalizeReason(standardReason) ?? standardReason;

    try {
      const parsedError = contract?.interface?.parseError?.(data);
      if (parsedError) return parsedError.name;
    } catch {}

    const selector = data.slice(0, 10);
    if (ERROR_SELECTOR_MAP[selector]) {
      return ERROR_SELECTOR_MAP[selector];
    }
  }

  for (const msg of collectNestedStrings(rawError)) {
    const customErrorName = extractCustomErrorNameFromMessage(msg);
    if (customErrorName) return customErrorName;

    const match = msg.match(/execution reverted:?\s*(.+)/i);
    if (match?.[1]) return match[1];
  }

  return null;
};

export type NormalizeFriendlyErrorOptions = ChainErrorOptions & {
  contract?: { interface?: any } | null;
  fallbackMessage?: string;
  fallbackType?: string;
  messageOverrides?: Record<string, string>;
  /** A domain may provide context-specific wording without replacing classification. */
  message?: string;
  preferDetailsForUnknown?: boolean;
};

export const defaultErrorTranslator = (_key: string, fallback?: string) => fallback ?? _key;

const attachDecodedReason = (error: any, contract?: { interface?: any } | null): any => {
  if (!contract) return error;
  const decodedReason = extractRevertReason(contract, error);
  if (!decodedReason) return error;

  if (error && typeof error === "object") {
    try {
      Object.defineProperty(error, "__dfDecodedReason", {
        value: decodedReason,
        configurable: true,
        writable: true,
      });
      return error;
    } catch {}
  }

  return {
    message: typeof error?.message === "string" ? error.message : String(error),
    __dfDecodedReason: decodedReason,
  };
};

export const normalizeFriendlyError = (
  error: any,
  t: TFunction,
  options: NormalizeFriendlyErrorOptions = {},
): ChainFriendlyError => {
  const enrichedError = attachDecodedReason(error, options.contract);
  const friendly = resolveFriendlyPresentation(enrichedError, t);
  const chainError = getChainErrorDetails(error, options);
  const reason = friendly.reason || friendly.type;
  const overriddenMessage = reason ? options.messageOverrides?.[reason] : undefined;
  const isUnknown = friendly.type === "UNKNOWN_ERROR";
  const hasDiagnostic = !(error instanceof ChainOperationError) || error.messageAvailable;
  const message =
    options.message || overriddenMessage ||
    (isUnknown && hasDiagnostic && options.preferDetailsForUnknown && friendly.details ? friendly.details :
      isUnknown && options.fallbackMessage ? options.fallbackMessage : friendly.message);
  const details = options.message || (!hasDiagnostic ? "" : overriddenMessage && friendly.details === friendly.message
    ? overriddenMessage : friendly.details);

  return {
    ...friendly,
    type: isUnknown && options.fallbackType ? options.fallbackType : friendly.type,
    message,
    details,
    retryable: chainError.retryable,
    category: chainError.category,
    operation: chainError.operation,
    chainError,
    ...(chainError.transactionHash ? { transactionHash: chainError.transactionHash } : {}),
    ...(chainError.transactionConfirmed !== undefined ? { transactionConfirmed: chainError.transactionConfirmed } : {}),
    ...(chainError.verificationFailure ? { verificationFailure: chainError.verificationFailure } : {}),
  };
};

/** All UI error entry points share classification and transaction context. */
export const getFriendlyError = (error: unknown, t: TFunction): ChainFriendlyError =>
  normalizeFriendlyError(error, t);

export const getFriendlyErrorMessage = (
  error: any,
  t: TFunction,
  fallbackMessage: string,
  options: Omit<NormalizeFriendlyErrorOptions, "fallbackMessage"> & {
    preferDetailsForUnknown?: boolean;
  } = {},
): string => {
  return normalizeFriendlyError(error, t, { ...options, fallbackMessage }).message;
};

export const normalizeErrorToError = (
  error: unknown,
  t: TFunction = defaultErrorTranslator as TFunction,
  options: NormalizeFriendlyErrorOptions = {},
): NormalizedError => {
  const friendly = normalizeFriendlyError(error, t, options);
  const chainError = getChainErrorDetails(error, options);
  const { transactionHash, transactionConfirmed, verificationFailure } = chainError;
  const i18n = error && typeof error === "object" && "i18n" in error ? error.i18n : undefined;
  return Object.assign(new Error(friendly.message), {
    type: friendly.type,
    reason: friendly.reason,
    details: friendly.details,
    code: friendly.reason || friendly.type || friendly.code,
    retryable: chainError.transactionConfirmed ? false : friendly.retryable,
    category: chainError.category,
    operation: chainError.operation,
    chainError,
    ...(i18n ? { i18n } : {}),
    friendly,
    ...(transactionHash ? { transactionHash } : {}),
    ...(transactionConfirmed !== undefined ? { transactionConfirmed } : {}),
    ...(verificationFailure ? { verificationFailure } : {}),
  });
};
