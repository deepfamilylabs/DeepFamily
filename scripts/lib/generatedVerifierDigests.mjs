import fs from "node:fs";
import path from "node:path";
import { verifierSource } from "../../lib/contractSources.js";
import { currentShieldedCandidateManifest } from "./shieldedArtifacts.mjs";
import { SHIELDED_SETUP_CIRCUITS } from "./shieldedProductionSetup.mjs";
import { RECEIVE_PRESENTATION_CIRCUITS } from "./zkCircuitSelection.mjs";

const json = (file) => JSON.parse(fs.readFileSync(file, "utf8"));

// Derive eligible paths from the deployment catalog, never from the review itself.
export function generatedVerifierDigests(root, { includePresentations = false } = {}) {
  const identity = json(path.join(root, "circuits/zk-artifacts-manifest.json")).circuits;
  const { circuits: shielded, linkKeys } = json(
    path.join(root, currentShieldedCandidateManifest({ root })),
  );
  const digests = new Map([
    [verifierSource("PersonCommitmentVerifier"), identity.person_commitment.solidityVerifierSha256],
    [verifierSource("MintDisclosureVerifier"), identity.mint_disclosure.solidityVerifierSha256],
  ]);
  for (const { action, verifierPath } of Object.values(SHIELDED_SETUP_CIRCUITS)) {
    if (verifierPath && shielded[action]?.verifierPath === verifierPath)
      digests.set(verifierPath, shielded[action].solidityVerifierSha256);
  }
  if (includePresentations) {
    for (const { kind, contractName } of Object.values(RECEIVE_PRESENTATION_CIRCUITS)) {
      const binding = linkKeys?.verifiers?.[kind];
      const source = verifierSource(contractName);
      if (binding?.path === source) digests.set(source, binding.sha256);
    }
  }
  return digests;
}
