import { deriveIdentityMaterial, wipeBytes } from "@deepfamily/protocol-core";
import { computeIdentityHash } from "../shared/crypto/identityHash";
import { serializeWorkerError } from "../shared/workers/workerErrors";
import type {
  CryptoWorkerCallMap,
} from "../shared/workers/cryptoWorkerClient";

export type CryptoWorkerHandlerMap = {
  [K in keyof CryptoWorkerCallMap]: (
    params: CryptoWorkerCallMap[K]["params"],
  ) => Promise<CryptoWorkerCallMap[K]["result"]> | CryptoWorkerCallMap[K]["result"];
};

export type CryptoWorkerRequest = {
  id: number;
  method: keyof CryptoWorkerCallMap;
  params: any;
};

export type CryptoWorkerResponse =
  | { id: number; ok: true; result: any }
  | { id: number; ok: false; error: { message: string; name?: string; code?: string } };

export { serializeWorkerError as serializeCryptoWorkerError };

/**
 * Production worker methods kept in a side-effect-free module so the exact
 * client/worker contract and serialization boundary can be exercised without
 * substituting UI mocks or a fake Worker implementation.
 */
export const cryptoWorkerHandlers: CryptoWorkerHandlerMap = {
  findPersonIdentities: async (params) => (await import("./identityDiscovery")).findPersonIdentities(params),
  computeIdentityHash: async ({ input }) => {
    return { identityHash: await computeIdentityHash(input) };
  },
  deriveIdentityMaterialV1: async ({ identity, rawPassphrase, identitySuiteId }) => {
    let material;
    try {
      material = await deriveIdentityMaterial({ identity, rawPassphrase, identitySuiteId });
      return {
        identitySuiteId: material.identitySuiteId,
        identity: material.identity,
        derivedSecretField: material.derivedSecretField.toString(),
        nameField: material.nameField.toString(),
        packedBirthGenderField: material.packedBirthGenderField.toString(),
        suiteCommitment: material.suiteCommitment.toString(),
        nameSecretCommitment: material.nameSecretCommitment.toString(),
        identityCommitment: material.identityCommitment.toString(),
        personHash: material.personHash,
      };
    } finally {
      wipeBytes(material?.identitySalt);
      wipeBytes(material?.derivedSecretBytes);
    }
  },

};

/** Handles one production Worker message and drops its secret-bearing params. */
export async function handleCryptoWorkerRequest(
  eventData: CryptoWorkerRequest | null | undefined,
  post: (response: CryptoWorkerResponse) => void,
): Promise<void> {
  let request = eventData || ({} as CryptoWorkerRequest);
  const { id, method } = request;
  try {
    const handler = (cryptoWorkerHandlers as any)[method];
    if (typeof id !== "number" || !method || typeof handler !== "function") {
      post({ id, ok: false, error: { message: "Invalid crypto worker request" } });
      return;
    }
    const result = await handler(request.params);
    post({ id, ok: true, result });
  } catch (error) {
    post({
      id,
      ok: false,
      error: serializeWorkerError(error),
    });
  } finally {
    // JavaScript strings cannot be zeroed. Bound the structured-clone lifetime
    // to this one job; cancellation additionally terminates the whole realm.
    if (request && typeof request === "object") request.params = undefined;
    request = undefined as any;
  }
}
