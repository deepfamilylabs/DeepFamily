// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cancelShieldedAssetPreview,
  getShieldedAssetWorkerGeneration,
  shieldedAssetWorkerCall,
  subscribeShieldedAssetWorkerLock,
  terminateShieldedAssetWorker,
} from "./shieldedAssetWorkerClient";
import { subscribePublicStateSyncProgress } from "./publicStateSyncProgress";
import { getChainErrorDetails, normalizeChainError, serializeChainError } from "@deepfamily/chain-client";
class FakeWorker {
  static instances: FakeWorker[] = [];
  requests: any[] = [];
  clones: any[] = [];
  listeners = new Map<string, ((event: any) => void)[]>();
  terminate = vi.fn();
  constructor() {
    FakeWorker.instances.push(this);
  }
  postMessage(request: any) {
    this.clones.push(structuredClone(request));
    this.requests.push(request);
  }
  addEventListener(type: string, callback: (event: any) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), callback]);
  }
  emit(type: string, data: any) {
    for (const callback of this.listeners.get(type) ?? []) callback({ data });
  }
}
const identity = {
  fullName: "Child",
  gender: 1,
  birthYear: 2000,
  birthMonth: 1,
  birthDay: 1,
  isBirthBC: false,
};
const context = {
  rpcUrl: "http://localhost:8545",
  chainId: "31337",
  factoryAddress: "0x1111111111111111111111111111111111111111",
  factoryDeploymentBlock: 1,
  familyAddress: "0x2222222222222222222222222222222222222222",
  readerAddress: "0x9999999999999999999999999999999999999999",
  lineageIndexAddress: "0x3333333333333333333333333333333333333333",
  poolAddress: "0x4444444444444444444444444444444444444444",
  poolDeploymentBlock: 2,
  assetKind: "native" as const,
};
function respond(worker: FakeWorker, result: unknown) {
  worker.emit("message", { id: worker.clones[worker.clones.length - 1].id, ok: true, result });
}
describe("asset Worker secret lifetime", () => {
  let unsubscribeProgress: (() => void) | undefined;
  beforeEach(() => {
    terminateShieldedAssetWorker();
    FakeWorker.instances = [];
    vi.stubGlobal("Worker", FakeWorker);
  });
  afterEach(() => {
    unsubscribeProgress?.();
    unsubscribeProgress = undefined;
    terminateShieldedAssetWorker();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
  it("restores canonical public errors across the Worker boundary without copying diagnostics", async () => {
    const promise = shieldedAssetWorkerCall("recover", { context });
    const worker = FakeWorker.instances[0];
    const raw = normalizeChainError(Object.assign(new Error("secret-network-diagnostic"), {
      code: "NETWORK_ERROR", request: { privateKey: "secret-key" }, witness: "secret-witness",
    }), { operation: "read" });
    worker.emit("message", {
      id: worker.clones[0].id, ok: false,
      error: structuredClone(serializeChainError(raw, "Asset operation could not be completed.")),
    });
    const failure = await promise.catch((error) => error);
    expect(failure.message).toBe("Asset operation could not be completed.");
    expect(getChainErrorDetails(failure)).toEqual({ category: "network", operation: "read", code: "NETWORK_ERROR", retryable: true });
    expect(failure).not.toHaveProperty("request");
    expect(failure).not.toHaveProperty("witness");
    expect(failure).not.toHaveProperty("cause");
    expect(JSON.stringify(failure)).not.toContain("secret");
    expect(worker.terminate).not.toHaveBeenCalled();
  });
  it.each([
    { category: "private", operation: "read", code: "NETWORK_ERROR", retryable: true },
    { category: "network", operation: "proving-secret", code: "NETWORK_ERROR", retryable: true },
    { category: "network", operation: "read", code: { witness: "secret" }, retryable: true },
    { category: "network", operation: "read", code: "privateCustomSecretCode", retryable: true },
    { category: "network", operation: "read", code: "NETWORK_ERROR", retryable: "yes" },
  ])("discards malformed public error metadata: %j", async (chainError) => {
    const promise = shieldedAssetWorkerCall("cancelPreview", {});
    const worker = FakeWorker.instances[0];
    worker.emit("message", {
      id: worker.clones[0].id, ok: false,
      error: { message: "Safe operation failure", chainError, cause: { witness: "secret" } },
    });
    const failure = await promise.catch((error) => error);
    expect(getChainErrorDetails(failure)).toMatchObject({ category: "unknown", code: "CHAIN_OPERATION_FAILED", retryable: false });
    expect(failure).not.toHaveProperty("cause");
    expect(failure).not.toHaveProperty("witness");
    expect(JSON.stringify(failure)).not.toContain("secret");
  });
  it("rejects accessor metadata without executing foreign getters", async () => {
    const promise = shieldedAssetWorkerCall("cancelPreview", {});
    const worker = FakeWorker.instances[0];
    const readCategory = vi.fn(() => { throw new Error("private getter"); });
    const chainError = Object.defineProperty({}, "category", { get: readCategory });
    worker.emit("message", { id: worker.clones[0].id, ok: false, error: { message: "Safe failure", chainError } });
    const failure = await promise.catch((error) => error);
    expect(readCategory).not.toHaveBeenCalled();
    expect(getChainErrorDetails(failure)).toMatchObject({ category: "unknown", code: "CHAIN_OPERATION_FAILED" });
  });
  it("clears dispatch envelopes after cloning and retains the session until lock", async () => {
    const promise = shieldedAssetWorkerCall("unlockIdentity", {
      identity,
      rawPassphrase: "private-identity",
      identitySuiteId: 1,
    });
    const worker = FakeWorker.instances[0];
    expect(worker.requests[0].params).toBeUndefined();
    expect(worker.clones[0].params.rawPassphrase).toBe("private-identity");
    worker.emit("message", {
      id: worker.clones[0].id,
      ok: true,
      result: { identity: null, independentKey: null },
    });
    await promise;
    expect(worker.terminate).not.toHaveBeenCalled();
    terminateShieldedAssetWorker();
    expect(worker.terminate).toHaveBeenCalledOnce();
  });
  it("publishes sync progress without completing the secret request or changing its realm", async () => {
    const listener = vi.fn();
    unsubscribeProgress = subscribePublicStateSyncProgress(listener);
    const promise = shieldedAssetWorkerCall("unlockIdentity", { identity, rawPassphrase: "private-progress-secret", identitySuiteId: 1 });
    let settled = false;
    void promise.then(() => { settled = true; });
    const worker = FakeWorker.instances[0];
    const progress = { domain: "authorization", phase: "download", completed: 1, total: 3, resumed: true };
    const before = getShieldedAssetWorkerGeneration();
    worker.emit("message", {
      type: "publicStateSyncProgress", progress,
      id: worker.clones[0].id, ok: true, result: { ignored: "not-a-secret-response" },
    });
    await Promise.resolve();

    expect(listener).toHaveBeenCalledExactlyOnceWith(progress);
    expect(settled).toBe(false);
    expect(worker.terminate).not.toHaveBeenCalled();
    expect(getShieldedAssetWorkerGeneration()).toBe(before);
    expect(worker.requests).toHaveLength(1);
    expect(worker.requests[0].params).toBeUndefined();
    respond(worker, { identity: null, independentKey: null });
    await expect(promise).resolves.toEqual({ identity: null, independentKey: null });
    expect(worker.terminate).not.toHaveBeenCalled();
  });
  it("ignores malformed progress envelopes without consuming a matching pending request", async () => {
    const listener = vi.fn();
    unsubscribeProgress = subscribePublicStateSyncProgress(listener);
    const promise = shieldedAssetWorkerCall("cancelPreview", {});
    const worker = FakeWorker.instances[0];
    let settled = false;
    void promise.then(() => { settled = true; });
    const valid = { domain: "lineage", phase: "verify", completed: 1, total: 2 };
    for (const progress of [
      undefined, null, {}, { ...valid, domain: "identity" }, { ...valid, phase: "proving" },
      { ...valid, completed: -1 }, { ...valid, total: 0 }, { ...valid, completed: 0.5 },
      { ...valid, total: Infinity }, { ...valid, total: "2" }, { ...valid, resumed: "yes" },
    ]) worker.emit("message", { type: "publicStateSyncProgress", progress, id: worker.clones[0].id, ok: true, result: "malformed" });
    await Promise.resolve();
    expect(listener).not.toHaveBeenCalled();
    expect(settled).toBe(false);
    respond(worker, { done: true });
    await expect(promise).resolves.toEqual({ done: true });
  });
  it("does not clear or extend a secret request timeout when progress arrives", async () => {
    vi.useFakeTimers();
    const promise = shieldedAssetWorkerCall("unlockIdentity", { identity, rawPassphrase: "timed-secret", identitySuiteId: 1 }, { timeoutMs: 100 });
    const rejected = expect(promise).rejects.toThrow("locked");
    const worker = FakeWorker.instances[0];
    vi.advanceTimersByTime(90);
    worker.emit("message", { type: "publicStateSyncProgress", progress: { domain: "authorization", phase: "verify", completed: 7, total: 10 } });
    expect(worker.terminate).not.toHaveBeenCalled();
    vi.advanceTimersByTime(10);
    await rejected;
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(worker.requests[0].params).toBeUndefined();
  });
  it("renews default liveness deadlines for active and queued calls only while synchronization advances", async () => {
    vi.useFakeTimers();
    const active = shieldedAssetWorkerCall("recover", { context });
    const queued = shieldedAssetWorkerCall("cancelPreview", {});
    const rejected = Promise.all([expect(active).rejects.toThrow("locked"), expect(queued).rejects.toThrow("locked")]);
    const worker = FakeWorker.instances[0];
    for (const completed of [1, 2]) {
      vi.advanceTimersByTime(239_000);
      worker.emit("message", { type: "publicStateSyncProgress", progress: { domain: "authorization", phase: "download", completed, total: 4 } });
      expect(worker.terminate).not.toHaveBeenCalled();
    }
    vi.advanceTimersByTime(239_999);
    expect(worker.terminate).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    await rejected;
    expect(worker.terminate).toHaveBeenCalledOnce();
  });
  it("cannot keep a stalled default request alive with repeated or regressing progress", async () => {
    vi.useFakeTimers();
    const active = shieldedAssetWorkerCall("recover", { context });
    const rejected = expect(active).rejects.toThrow("locked");
    const worker = FakeWorker.instances[0];
    vi.advanceTimersByTime(200_000);
    const progress = { domain: "lineage", phase: "verify", completed: 2, total: 4 };
    worker.emit("message", { type: "publicStateSyncProgress", progress });
    vi.advanceTimersByTime(200_000);
    for (const change of [{}, { completed: 1 }, { total: 5 }, { resumed: true }])
      worker.emit("message", { type: "publicStateSyncProgress", progress: { ...progress, ...change } });
    vi.advanceTimersByTime(39_999);
    expect(worker.terminate).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    await rejected;
    expect(worker.terminate).toHaveBeenCalledOnce();
  });
  it("renews for a phase's first empty completion once, then times out if completion only repeats", async () => {
    vi.useFakeTimers();
    const active = shieldedAssetWorkerCall("recover", { context });
    const rejected = expect(active).rejects.toThrow("locked");
    const worker = FakeWorker.instances[0];
    vi.advanceTimersByTime(200_000);
    const progress = { domain: "authorization", phase: "catchup", completed: 0, total: 0 };
    worker.emit("message", { type: "publicStateSyncProgress", progress });
    vi.advanceTimersByTime(200_000);
    worker.emit("message", { type: "publicStateSyncProgress", progress });
    vi.advanceTimersByTime(39_999);
    expect(worker.terminate).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    await rejected;
    expect(worker.terminate).toHaveBeenCalledOnce();
  });
  it("tracks fresh progress for the next queued operation after a response resets its counters", async () => {
    vi.useFakeTimers();
    const first = shieldedAssetWorkerCall("recover", { context });
    const queued = shieldedAssetWorkerCall("recover", { context });
    const rejected = expect(queued).rejects.toThrow("locked");
    const worker = FakeWorker.instances[0];
    worker.emit("message", { type: "publicStateSyncProgress", progress: { domain: "lineage", phase: "verify", completed: 100, total: 200 } });
    worker.emit("message", { id: worker.clones[0].id, ok: true, result: {} });
    await first;
    vi.advanceTimersByTime(200_000);
    worker.emit("message", { type: "publicStateSyncProgress", progress: { domain: "lineage", phase: "verify", completed: 1, total: 20 } });
    vi.advanceTimersByTime(239_999);
    expect(worker.terminate).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    await rejected;
    expect(worker.terminate).toHaveBeenCalledOnce();
  });
  it("rejects progress from a terminated realm before and after a replacement starts", async () => {
    const listener = vi.fn();
    unsubscribeProgress = subscribePublicStateSyncProgress(listener);
    const promise = shieldedAssetWorkerCall("unlockIdentity", { identity, rawPassphrase: "old-secret", identitySuiteId: 1 });
    const old = FakeWorker.instances[0];
    const rejected = expect(promise).rejects.toThrow("locked");
    terminateShieldedAssetWorker();
    await rejected;
    const progress = { domain: "lineage", phase: "catchup", completed: 1, total: 2 };
    old.emit("message", { type: "publicStateSyncProgress", progress });
    expect(listener).not.toHaveBeenCalled();
    const replacement = shieldedAssetWorkerCall("cancelPreview", {});
    const next = FakeWorker.instances[1];
    old.emit("message", { type: "publicStateSyncProgress", progress, id: next.clones[0].id });
    expect(listener).not.toHaveBeenCalled();
    next.emit("message", { type: "publicStateSyncProgress", progress });
    expect(listener).toHaveBeenCalledExactlyOnceWith(progress);
    respond(next, { done: true });
    await expect(replacement).resolves.toEqual({ done: true });
  });
  it("lock rejects pending jobs and ignores late responses from the old realm", async () => {
    const promise = shieldedAssetWorkerCall("unlockIdentity", {
      identity,
      rawPassphrase: "secret",
      identitySuiteId: 1,
    });
    const old = FakeWorker.instances[0];
    const rejected = expect(promise).rejects.toThrow("locked");
    terminateShieldedAssetWorker();
    await rejected;
    const replacement = shieldedAssetWorkerCall("cancelPreview", {});
    const next = FakeWorker.instances[1];
    old.emit("message", { id: next.clones[0].id, ok: true, result: { leaked: true } });
    next.emit("message", { id: next.clones[0].id, ok: true, result: { ok: true } });
    await expect(replacement).resolves.toEqual({ ok: true });
  });
  it("timeout destroys all jobs instead of keeping a forgotten root unlocked", async () => {
    vi.useFakeTimers();
    const promise = shieldedAssetWorkerCall("cancelPreview", {}, { timeoutMs: 10 });
    const rejected = expect(promise).rejects.toThrow("locked");
    vi.advanceTimersByTime(10);
    await rejected;
    expect(FakeWorker.instances[0].terminate).toHaveBeenCalledOnce();
  });
  it("abort destroys the realm", async () => {
    const controller = new AbortController();
    const promise = shieldedAssetWorkerCall(
      "unlockIdentity",
      { identity, rawPassphrase: "secret-abort", identitySuiteId: 1 },
      { signal: controller.signal },
    );
    const rejected = expect(promise).rejects.toThrow("locked");
    controller.abort();
    await rejected;
    expect(FakeWorker.instances[0].terminate).toHaveBeenCalledOnce();
  });
  it("failed clone discards diagnostics which could contain secrets", async () => {
    vi.spyOn(FakeWorker.prototype, "postMessage").mockImplementation(() => {
      throw new Error("secret-clone");
    });
    await expect(
      shieldedAssetWorkerCall("unlockIdentity", { identity, rawPassphrase: "secret-clone", identitySuiteId: 1 }),
    ).rejects.toThrow("locked");
    expect(FakeWorker.instances[0].requests).toHaveLength(0);
  });
  it("cancelling a nonexistent preview does not start a secret session", async () => {
    await cancelShieldedAssetPreview();
    expect(FakeWorker.instances).toHaveLength(0);
  });
  it("notifies public session owners on lock and advances the generation", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeShieldedAssetWorkerLock(listener);
    const before = getShieldedAssetWorkerGeneration();
    terminateShieldedAssetWorker();
    expect(listener).toHaveBeenCalledOnce();
    expect(getShieldedAssetWorkerGeneration()).toBeGreaterThan(before);
    unsubscribe();
  });
  it("keeps the new-wallet backup challenge across realm destruction until manual restore", async () => {
    const fingerprint = `0x${"ab".repeat(32)}`;
    const created = shieldedAssetWorkerCall("createIndependentKey", {
      expectedCredentialsHandle: "credentials:test",
      intent: "create",
      rootSource: "random",
      context,
    });
    respond(FakeWorker.instances[0], {
      independentKey: { keyFingerprint: fingerprint, backupRequired: true },
    });
    await created;
    expect(sessionStorage.getItem("deepfamily:pending-independent-key-backups:v1")).toContain(fingerprint);
    terminateShieldedAssetWorker();

    const restored = shieldedAssetWorkerCall("restoreSignature", {
      expectedCredentialsHandle: "credentials:test",
      signerAddress: context.familyAddress,
      signature: "signature-secret",
      expectedFingerprint: fingerprint,
      context,
    });
    const signatureWorker = FakeWorker.instances[1];
    expect(signatureWorker.clones[0].params.pendingBackupFingerprints).toContain(fingerprint);
    expect(signatureWorker.requests[0].params).toBeUndefined();
    respond(signatureWorker, {
      independentKey: { keyFingerprint: fingerprint, backupRequired: true, recoveryVerified: false },
    });
    await restored;
    terminateShieldedAssetWorker();

    const imported = shieldedAssetWorkerCall("importRecoveryMaterial", {
      expectedCredentialsHandle: "credentials:test",
      format: "shieldedKey",
      material: "manual-root-secret",
      expectedFingerprint: fingerprint,
      context,
    });
    const importWorker = FakeWorker.instances[2];
    // The original public challenge is also available when the page's local
    // expected fingerprint was lost during a lock or reload.
    expect(importWorker.clones[0].params.pendingBackupFingerprints).toContain(fingerprint);
    expect(importWorker.requests[0].params).toBeUndefined();
    expect(importWorker.clones[0].params.material).toBe("manual-root-secret");
    respond(importWorker, {
      independentKey: { keyFingerprint: fingerprint, backupRequired: false, recoveryVerified: true },
    });
    await imported;
    expect(sessionStorage.getItem("deepfamily:pending-independent-key-backups:v1") ?? "").not.toContain(
      fingerprint,
    );
    terminateShieldedAssetWorker();

    const reopened = shieldedAssetWorkerCall("restoreSignature", {
      expectedCredentialsHandle: "credentials:test",
      signerAddress: context.familyAddress,
      signature: "other-signature-secret",
      expectedFingerprint: fingerprint,
      context,
    });
    const next = FakeWorker.instances[3];
    expect(next.clones[0].params.pendingBackupFingerprints).not.toContain(fingerprint);
    respond(next, { identity: null, independentKey: null });
    await reopened;
  });
  it("keeps the backup challenge when a material import fails", async () => {
    const fingerprint = `0x${"cd".repeat(32)}`;
    const created = shieldedAssetWorkerCall("createIndependentKey", {
      expectedCredentialsHandle: "credentials:test",
      intent: "create",
      rootSource: "random",
      context,
    });
    respond(FakeWorker.instances[0], {
      independentKey: { keyFingerprint: fingerprint, backupRequired: true, recoveryVerified: false },
    });
    await created;
    terminateShieldedAssetWorker();
    const failed = shieldedAssetWorkerCall("importRecoveryMaterial", {
      expectedCredentialsHandle: "credentials:test",
      format: "mnemonic",
      material: "other words",
      expectedFingerprint: fingerprint,
      context,
    });
    const next = FakeWorker.instances[1];
    next.emit("message", {
      id: next.clones[0].id,
      ok: false,
      error: { message: "Key fingerprint differs from the original wallet." },
    });
    await expect(failed).rejects.toThrow("fingerprint differs");
    terminateShieldedAssetWorker();
    const restored = shieldedAssetWorkerCall("restoreSignature", {
      expectedCredentialsHandle: "credentials:test",
      signerAddress: context.familyAddress,
      signature: "candidate-signature-secret",
      context,
    });
    const last = FakeWorker.instances[2];
    expect(last.clones[0].params.pendingBackupFingerprints).toContain(fingerprint);
    respond(last, { identity: null, independentKey: null });
    await restored;
  });
  it("leaves unrelated credentials challenges intact when an import is still a candidate", async () => {
    const fingerprints = [`0x${"12".repeat(32)}`, `0x${"34".repeat(32)}`];
    for (const fingerprint of fingerprints) {
      const created = shieldedAssetWorkerCall("createIndependentKey", {
        expectedCredentialsHandle: "credentials:original",
        intent: "create",
        rootSource: "random",
        context,
      });
      respond(FakeWorker.instances[0], {
        independentKey: { keyFingerprint: fingerprint, backupRequired: true },
      });
      await created;
    }
    terminateShieldedAssetWorker();
    const candidate = shieldedAssetWorkerCall("importRecoveryMaterial", {
      expectedCredentialsHandle: "credentials:other",
      format: "shieldedKey",
      material: "other-secret",
      pendingBackupFingerprints: [],
      context,
    });
    const worker = FakeWorker.instances[1];
    for (const fingerprint of fingerprints)
      expect(worker.clones[0].params.pendingBackupFingerprints).toContain(fingerprint);
    respond(worker, {
      independentKey: {
        keyFingerprint: `0x${"56".repeat(32)}`,
        recoveryVerified: false,
        backupRequired: false,
      },
    });
    await candidate;
    for (const fingerprint of fingerprints)
      expect(sessionStorage.getItem("deepfamily:pending-independent-key-backups:v1")).toContain(fingerprint);
    const verified = shieldedAssetWorkerCall("importRecoveryMaterial", {
      expectedCredentialsHandle: "credentials:original",
      format: "mnemonic",
      material: "saved-words",
      context,
    });
    respond(worker, {
      independentKey: { keyFingerprint: fingerprints[1], recoveryVerified: true, backupRequired: false },
    });
    await verified;
    expect(sessionStorage.getItem("deepfamily:pending-independent-key-backups:v1")).toContain(
      fingerprints[0],
    );
    expect(sessionStorage.getItem("deepfamily:pending-independent-key-backups:v1")).not.toContain(
      fingerprints[1],
    );
  });

  it("reloads only public pending fingerprints for a new client instance", async () => {
    const fingerprint = `0x${"ef".repeat(32)}`;
    sessionStorage.setItem(
      "deepfamily:pending-independent-key-backups:v1",
      JSON.stringify([fingerprint, "not-a-fingerprint"]),
    );
    vi.resetModules();
    const reloaded = await import("./shieldedAssetWorkerClient");
    try {
      const candidate = reloaded.shieldedAssetWorkerCall("restoreSignature", {
        expectedCredentialsHandle: "credentials:test",
        signerAddress: context.familyAddress,
        signature: "reload-signature-secret",
        context,
      });
      const next = FakeWorker.instances[0];
      expect(next.clones[0].params.pendingBackupFingerprints).toEqual([fingerprint]);
      respond(next, {
        independentKey: { keyFingerprint: fingerprint, backupRequired: true, recoveryVerified: false },
      });
      await candidate;
      expect(sessionStorage.getItem("deepfamily:pending-independent-key-backups:v1")).toBe(
        JSON.stringify([fingerprint]),
      );
      expect(sessionStorage.getItem("deepfamily:pending-independent-key-backups:v1")).not.toContain(
        "reload-signature-secret",
      );
      const imported = reloaded.shieldedAssetWorkerCall("importRecoveryMaterial", {
        expectedCredentialsHandle: "credentials:after-reload",
        format: "mnemonic",
        material: "saved-backup-words",
        context,
      });
      expect(next.clones[1].params.expectedFingerprint).toBeUndefined();
      expect(next.clones[1].params.pendingBackupFingerprints).toEqual([fingerprint]);
      respond(next, {
        independentKey: { keyFingerprint: fingerprint, recoveryVerified: true, backupRequired: false },
      });
      await imported;
      expect(sessionStorage.getItem("deepfamily:pending-independent-key-backups:v1")).toBeNull();
    } finally {
      reloaded.terminateShieldedAssetWorker();
      sessionStorage.clear();
    }
  });
});
