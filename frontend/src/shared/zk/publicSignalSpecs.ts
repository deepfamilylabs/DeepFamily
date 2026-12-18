export {
  MINT_DISCLOSURE_V1_PUBLIC_SIGNAL_SPEC,
  PERSON_RELATION_V1_PUBLIC_SIGNAL_SPEC,
  PUBLIC_SIGNAL_SPECS,
  PUBLIC_SIGNAL_SPECS_BY_PURPOSE,
  decodeMintDisclosurePublicSignals,
  getPublicSignalSpec,
  getPublicSignalSpecByPurpose,
  normalizePublicSignalsForSpec,
} from "@deepfamily/protocol-core";

import { decodePersonRelationPublicSignals as decodePersonRelationPublicSignalsRaw } from "@deepfamily/protocol-core";

export type {
  DecodePublicSignalsOptions,
  MintDisclosurePublicSignals as MintDisclosurePublicSignalsStruct,
  PublicSignalSpec,
  PublicSignalValue,
} from "@deepfamily/protocol-core";

export type PersonRelationPublicSignalsStruct = {
  identityCommitment: bigint;
  fatherIdentityCommitment: bigint;
  motherIdentityCommitment: bigint;
  submitterAndSelfSuiteId: bigint;
};

export function decodePersonRelationPublicSignals(
  publicSignals: ReadonlyArray<string | number | bigint>,
): PersonRelationPublicSignalsStruct {
  return decodePersonRelationPublicSignalsRaw(publicSignals) as PersonRelationPublicSignalsStruct;
}
