import fs from "node:fs";
import { fileURLToPath } from "node:url";
import {
  normalizePassphrase,
} from "@deepfamily/protocol-core";
import { describe, expect, it, vi } from "vitest";
import {
  cryptoWorkerHandlers,
  handleCryptoWorkerRequest,
  serializeCryptoWorkerError,
  type CryptoWorkerRequest,
  type CryptoWorkerResponse,
} from "./cryptoWorkerHandlers";

const vectorPath = fileURLToPath(
  new URL("../../../protocol-vectors/relationship-versions-v1.json", import.meta.url),
);
const vector = JSON.parse(fs.readFileSync(vectorPath, "utf8")) as any;
const identity = vector.identityInput;

describe("production crypto worker handlers", () => {
  it("runs the committed golden vector through the real fresh-v1 handler boundary", async () => {
    const material = await cryptoWorkerHandlers.deriveIdentityMaterialV1({
      identity,
      rawPassphrase: vector.identity.rawPassphrase,
      identitySuiteId: vector.identity.identitySuiteId,
    });
    expect(material).toEqual({
      identitySuiteId: vector.identity.identitySuiteId,
      identity: {
        ...identity,
        fullName: vector.identity.canonicalFullName,
      },
      derivedSecretField: vector.identity.derivedSecretField,
      nameField: vector.identity.nameField,
      packedBirthGenderField: vector.identity.packedBirthGenderField,
      suiteCommitment: vector.identity.suiteCommitment,
      nameSecretCommitment: vector.identity.nameSecretCommitment,
      identityCommitment: vector.identity.identityCommitment,
      personHash: vector.identity.personHash,
    });
    expect(material).not.toHaveProperty("identitySalt");
    expect(material).not.toHaveProperty("derivedSecretBytes");

  });

  it("dispatches the real handler, serializes failures, and clears each Worker request", async () => {
    const responses: CryptoWorkerResponse[] = [];
    const successRequest: CryptoWorkerRequest = {
      id: 41,
      method: "deriveIdentityMaterialV1",
      params: { identity, rawPassphrase: vector.identity.rawPassphrase },
    };
    await handleCryptoWorkerRequest(successRequest, (response) => responses.push(response));
    expect(successRequest.params).toBeUndefined();
    expect(responses[0]).toEqual({
      id: 41,
      ok: true,
      result: expect.objectContaining({ personHash: vector.identity.personHash }),
    });

    const rawPassphrase = "worker-error-passphrase-\u00e9-sentinel";
    const failureRequest: CryptoWorkerRequest = {
      id: 42,
      method: "deriveIdentityMaterialV1",
      params: { identity, rawPassphrase, identitySuiteId: 999 },
    };
    await handleCryptoWorkerRequest(failureRequest, (response) => responses.push(response));
    expect(failureRequest.params).toBeUndefined();
    expect(responses[1]).toMatchObject({
      id: 42,
      ok: false,
      error: {
        name: "UnsupportedProtocolError",
        code: "UNSUPPORTED_IDENTITY_SUITE",
      },
    });
    expect(JSON.stringify(responses)).not.toContain(rawPassphrase);
    expect(
      serializeCryptoWorkerError(
        Object.assign(new Error(`failed for ${rawPassphrase.normalize("NFC")}`), {
          code: "KDF_FAILED",
        }),
      ),
    ).toMatchObject({ message: "Identity key derivation failed", code: "KDF_FAILED" });
  });

  it("redacts nested shared-identity passphrases from Worker errors", async () => {
    const rawPassphrase = "nested-worker-passphrase-\u00e9-sentinel";
    const computeHash = vi.spyOn(cryptoWorkerHandlers, "computeIdentityHash").mockRejectedValueOnce(
      Object.assign(new Error(`derive failed for ${rawPassphrase.normalize("NFC")}`), {
        code: "KDF_FAILED",
      }),
    );
    const request: CryptoWorkerRequest = {
      id: 43,
      method: "computeIdentityHash",
      params: { input: { ...identity, passphrase: rawPassphrase } },
    };
    const responses: CryptoWorkerResponse[] = [];

    await handleCryptoWorkerRequest(request, (response) => responses.push(response));

    expect(request.params).toBeUndefined();
    expect(responses[0]).toMatchObject({
      id: 43,
      ok: false,
      error: { message: "Identity key derivation failed", code: "KDF_FAILED" },
    });
    expect(JSON.stringify(responses)).not.toContain(rawPassphrase);
    expect(JSON.stringify(responses)).not.toContain(rawPassphrase.normalize("NFC"));
    computeHash.mockRestore();
  });

  it("redacts the protocol-normalized secret, not only the raw input", async () => {
    const rawPassphrase = "\u0085 a\u030a-worker-secret\u3000";
    const normalizedPassphrase = normalizePassphrase(rawPassphrase);
    expect(normalizedPassphrase).toBe("a\u030a-worker-secret");
    const computeHash = vi
      .spyOn(cryptoWorkerHandlers, "computeIdentityHash")
      .mockRejectedValueOnce(new Error(`derive failed for ${normalizedPassphrase}`));
    const request: CryptoWorkerRequest = {
      id: 44,
      method: "computeIdentityHash",
      params: { input: { ...identity, passphrase: rawPassphrase } },
    };
    const responses: CryptoWorkerResponse[] = [];

    await handleCryptoWorkerRequest(request, (response) => responses.push(response));

    expect(responses[0]).toMatchObject({
      id: 44,
      ok: false,
      error: { message: "Local cryptographic operation failed" },
    });
    expect(JSON.stringify(responses)).not.toContain(rawPassphrase);
    expect(JSON.stringify(responses)).not.toContain(normalizedPassphrase);
    computeHash.mockRestore();
  });
});
