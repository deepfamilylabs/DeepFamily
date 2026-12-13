import type { TransactionErrorContext } from "@deepfamily/chain-client";
import type { TFunction } from "i18next";
import type { FriendlyError } from "../../../../../shared/lib/errors";
import type {
  ExecuteMintFlowResult,
  MintProfile,
  MintDisclosurePublicSignals,
} from "../../../services/mintNftService";

export type { ExecuteMintFlowResult, MintProfile, MintDisclosurePublicSignals };

export type MintNFTT = TFunction;

export interface MintNFTFormValues {
  birthPlace: string;
  isDeathBC: boolean;
  deathYear: number | "";
  deathMonth: number | "";
  deathDay: number | "";
  deathPlace: string;
  storyTitle: string;
  story: string;
  nickname: string;
  disclosureMask: number;
  publishStory: boolean;
  avatar: string;
  avatarAccepted: boolean;
}

export interface MintPersonInfo {
  fullName: string;
  gender: number;
  birthYear: number;
  birthMonth: number;
  birthDay: number;
  isBirthBC: boolean;
}

export interface MintConsents {
  public: boolean;
  age: boolean;
  legal: boolean;
}

export interface MintNftFlowArgs {
  history: number;
  personHash: string;
  versionIndex: number;
  selfSuiteId: number;
  proofEnvelope: any;
  publicSignals: MintDisclosurePublicSignals;
  birthCutoff: number;
  profile: MintProfile;
  avatar: string;
  storyTitle?: string;
  story?: string;
  onTransactionSubmitted?: (transactionHash: string) => void;
}

export interface MintNFTSuccessResultView {
  tokenId: string;
  personHash: string;
  versionIndex: number;
  transactionHash: string;
  blockNumber: number;
  events: { PersonNFTMinted: any };
}

export interface MintNFTErrorResultView extends TransactionErrorContext {
  type: string;
  message: string;
  details: string;
  retryable?: boolean;
}
