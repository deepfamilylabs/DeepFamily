import {
  MINT_DISCLOSURE_PROOF_DEFINITION,
  PERSON_RELATION_PROOF_DEFINITION,
} from "@deepfamily/protocol-core";

function defineNodeDescriptor(definition, nodeFiles) {
  return Object.freeze({
    ...definition,
    files: Object.freeze({
      node: Object.freeze({
        wasm: Object.freeze(nodeFiles.wasm),
        zkey: Object.freeze(nodeFiles.zkey),
        vkey: Object.freeze(nodeFiles.vkey),
      }),
    }),
  });
}

export const PERSON_RELATION_PROOF_DESCRIPTOR = defineNodeDescriptor(
  PERSON_RELATION_PROOF_DEFINITION,
  {
    wasm: [
      "frontend/public/zk/identity/person_commitment.wasm",
      "zk-artifacts/circuits/person_commitment_js/person_commitment.wasm",
      "zk-artifacts/circuits/person_commitment.wasm",
      "artifacts/circuits/person_commitment_js/person_commitment.wasm",
      "artifacts/circuits/person_commitment.wasm",
    ],
    zkey: [
      "frontend/public/zk/identity/person_commitment_final.zkey",
      "zk-artifacts/circuits/person_commitment_final.zkey",
      "artifacts/circuits/person_commitment_final.zkey",
    ],
    vkey: [
      "frontend/public/zk/identity/person_commitment.vkey.json",
      "zk-artifacts/circuits/person_commitment.vkey.json",
    ],
  },
);

export const MINT_DISCLOSURE_PROOF_DESCRIPTOR = defineNodeDescriptor(
  MINT_DISCLOSURE_PROOF_DEFINITION,
  {
    wasm: [
      "frontend/public/zk/identity/mint_disclosure.wasm",
      "zk-artifacts/circuits/mint_disclosure_js/mint_disclosure.wasm",
      "zk-artifacts/circuits/mint_disclosure.wasm",
      "artifacts/circuits/mint_disclosure_js/mint_disclosure.wasm",
      "artifacts/circuits/mint_disclosure.wasm",
    ],
    zkey: [
      "frontend/public/zk/identity/mint_disclosure_final.zkey",
      "zk-artifacts/circuits/mint_disclosure_final.zkey",
      "artifacts/circuits/mint_disclosure_final.zkey",
    ],
    vkey: [
      "frontend/public/zk/identity/mint_disclosure.vkey.json",
      "zk-artifacts/circuits/mint_disclosure.vkey.json",
    ],
  },
);

export const PROOF_DESCRIPTORS = Object.freeze({
  [PERSON_RELATION_PROOF_DESCRIPTOR.key]: PERSON_RELATION_PROOF_DESCRIPTOR,
  [MINT_DISCLOSURE_PROOF_DESCRIPTOR.key]: MINT_DISCLOSURE_PROOF_DESCRIPTOR,
});

export const PROOF_DESCRIPTORS_BY_PURPOSE = Object.freeze({
  [PERSON_RELATION_PROOF_DESCRIPTOR.purpose]: PERSON_RELATION_PROOF_DESCRIPTOR,
  [MINT_DISCLOSURE_PROOF_DESCRIPTOR.purpose]: MINT_DISCLOSURE_PROOF_DESCRIPTOR,
});

export function getProofDescriptor(key) {
  const descriptor = PROOF_DESCRIPTORS[key];
  if (!descriptor) {
    throw new Error(`Unknown proof descriptor: ${key}`);
  }
  return descriptor;
}

export function getProofDescriptorByPurpose(purpose) {
  const descriptor = PROOF_DESCRIPTORS_BY_PURPOSE[purpose];
  if (!descriptor) {
    throw new Error(`Unknown proof descriptor purpose: ${purpose}`);
  }
  return descriptor;
}
