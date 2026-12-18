// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Contract } from "ethers";
import { useMintDisclosureProof } from "./useMintDisclosureProof";

const personHash = `0x${"12".repeat(32)}`;
const identityResult = {
  identitySuiteId: 1,
  identity: {
    fullName: "Ada Lovelace",
    gender: 2,
    birthYear: 1815,
    birthMonth: 12,
    birthDay: 10,
    isBirthBC: false,
  },
  derivedSecretField: "1",
  identityCommitment: "1",
  personHash,
  nameField: "2",
  suiteCommitment: "3",
  packedBirthGenderField: "4",
};
const generatedProof = {
  proof: { pi_a: [], pi_b: [], pi_c: [] },
  publicSignals: ["1", "99", "10", "11", "12", "170", "3"],
};

const reader = {
  runner: {
    provider: {
      getNetwork: async () => ({ chainId: 31337n }),
      getBlock: async () => ({ timestamp: 1770000000 }),
    },
  },
  getAddress: async () => "0x00000000000000000000000000000000000000bb",
} as unknown as Contract;

function proofArgs() {
  return {
    address: "0x00000000000000000000000000000000000000aa",
    reader,
    versionIndex: 1,
    personInfo: identityResult.identity,
    formData: {
      birthPlace: "London",
      isDeathBC: false,
      deathYear: "" as const,
      deathMonth: "" as const,
      deathDay: "" as const,
      deathPlace: "",
      storyTitle: "",
      story: "Math",
      nickname: "",
      avatar: "0x",
      avatarAccepted: false,
      publishStory: false,
      disclosureMask: 4,
    },
    targetPersonHash: personHash,
    selfSuiteId: 1,
    getPassphrase: () => "secret",
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const mocks = vi.hoisted(() => ({
  zkWorkerCall: vi.fn(),
  cryptoWorkerCall: vi.fn(),
  formatGroth16ProofForContract: vi.fn(),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (_key: string, fallback?: string) => fallback ?? _key,
  }),
}));

vi.mock("../../../../../shared/workers/zkWorkerClient", () => ({
  zkWorkerCall: (...args: any[]) => mocks.zkWorkerCall(...args),
}));

vi.mock("../../../../../shared/workers/cryptoWorkerClient", () => ({
  cryptoWorkerCall: (...args: any[]) => mocks.cryptoWorkerCall(...args),
}));

vi.mock("../../../../../shared/zk/zk", () => ({
  computeMintDisclosureFields: () => ({
    packedDisclosureParams: 99n,
    disclosedNameField: 10n,
    packedDisclosedBirthGender: 11n,
    mintContextField: 12n,
  }),
  formatGroth16ProofForContract: (...args: any[]) => mocks.formatGroth16ProofForContract(...args),
}));

vi.mock("../../../../../shared/zk/proofDescriptors", () => ({
  MINT_DISCLOSURE_PROOF_DESCRIPTOR: { circuitId: 1, proofEncodingId: 1 },
}));

vi.mock("../../../../../shared/identity/fullName", () => ({
  safeCanonicalizeFullName: (value: string) => value.trim(),
}));

describe("useMintDisclosureProof", () => {
  afterEach(cleanup);

  beforeEach(() => {
    mocks.zkWorkerCall.mockReset();
    mocks.cryptoWorkerCall.mockReset();
    mocks.formatGroth16ProofForContract.mockReset();
    mocks.formatGroth16ProofForContract.mockReturnValue({
      circuitId: 1,
      proofEncodingId: 1,
      proofData: "0xproof",
    });
    mocks.cryptoWorkerCall.mockResolvedValue(identityResult);
    mocks.zkWorkerCall.mockImplementation((method: string) => {
      if (method === "generateMintDisclosureProof") {
        return Promise.resolve({
          proof: { pi_a: [], pi_b: [], pi_c: [] },
          publicSignals: ["1", "99", "10", "11", "12", "170", "3"],
        });
      }
      if (method === "verifyMintDisclosureProof") {
        return Promise.resolve({ ok: true });
      }
      return Promise.reject(new Error(`unexpected zk method ${method}`));
    });
  });

  it("proves the complete private identity but returns only the chosen birth year", async () => {
    const { result } = renderHook(() => useMintDisclosureProof());

    let proofResult: Awaited<ReturnType<typeof result.current.generateDisclosureProof>>;
    await act(async () => {
      proofResult = await result.current.generateDisclosureProof({
        address: "0x00000000000000000000000000000000000000aa",
        reader,
        versionIndex: 1,
        personInfo: {
          fullName: " Ada Lovelace ",
          gender: 2,
          birthYear: 1815,
          birthMonth: 12,
          birthDay: 10,
          isBirthBC: false,
        },
        formData: {
          birthPlace: "London",
          isDeathBC: false,
          deathYear: "" as const,
          deathMonth: "" as const,
          deathDay: "" as const,
          deathPlace: "",
          storyTitle: "  Mathematical legacy  ",
          story: "Math",
          nickname: "",
          avatar: "0x",
          avatarAccepted: false,
          publishStory: false,
          disclosureMask: 4,
        },
        targetPersonHash: personHash,
        selfSuiteId: 1,
        getPassphrase: () => "secret",
      });
    });

    expect(mocks.cryptoWorkerCall).toHaveBeenCalledWith(
      "deriveIdentityMaterialV1",
      expect.objectContaining({
        identity: expect.objectContaining({ fullName: "Ada Lovelace" }),
        rawPassphrase: "secret",
        identitySuiteId: 1,
      }),
      { timeoutMs: 240_000 },
    );
    expect(mocks.zkWorkerCall).toHaveBeenNthCalledWith(
      1,
      "generateMintDisclosureProof",
      expect.objectContaining({
        minterAddress: "0x00000000000000000000000000000000000000aa",
        selfSuiteId: 1,
        disclosureMask: 4,
        birthCutoff: 20080202,
        mintContext: expect.any(BigInt),
        person: expect.objectContaining({
          fullName: "Ada Lovelace",
          birthYear: 1815,
          birthMonth: 12,
          birthDay: 10,
          gender: 2,
        }),
      }),
      { timeoutMs: 240_000 },
    );
    expect(proofResult!).toEqual(
      expect.objectContaining({
        computedPersonHash: personHash,
        proofEnvelope: { circuitId: 1, proofEncodingId: 1, proofData: "0xproof" },
        avatar: "0x",
        story: "",
        storyTitle: "",
        profile: expect.objectContaining({
          disclosureMask: 4,
          identity: {
            fullName: "",
            birthYear: 1815,
            birthMonth: 0,
            birthDay: 0,
            gender: 0,
            isBirthBC: false,
          },
          supplement: expect.objectContaining({
            birthPlace: "",
            deathYear: 0,
          }),
        }),
      }),
    );
    expect(proofResult!.profile.supplement).not.toHaveProperty("storyTitle");
    expect(mocks.formatGroth16ProofForContract).toHaveBeenCalledWith(expect.anything(), {
      circuitId: 1,
      proofEncodingId: 1,
    });
    expect(proofResult!.commitments).toEqual({ identityCommitment: 1n, suiteCommitment: 3n });
    expect(proofResult!).not.toHaveProperty("publicSignals");
    expect(result.current.proofStep).toBe("verified");
  });

  it.each([
    [0, "Mint identity or minter mismatch"],
    [1, "Mint disclosure mismatch"],
    [2, "Mint disclosure mismatch"],
    [3, "Mint disclosure mismatch"],
    [4, "Mint disclosure mismatch"],
    [5, "Mint identity or minter mismatch"],
    [6, "Disclosure suite commitment mismatch"],
  ] as const)(
    "rejects a proof with a different public signal at position %i",
    async (index, message) => {
      const { result } = renderHook(() => useMintDisclosureProof());
      const publicSignals = generatedProof.publicSignals.slice();
      publicSignals[index] = "47";
      mocks.zkWorkerCall.mockResolvedValueOnce({ ...generatedProof, publicSignals });
      await act(async () => {
        await expect(result.current.generateDisclosureProof(proofArgs())).rejects.toThrow(message);
      });
    },
  );

  it("stops before proving when the credentials derive a different record", async () => {
    const { result } = renderHook(() => useMintDisclosureProof());
    await act(async () => {
      await expect(
        result.current.generateDisclosureProof({
          ...proofArgs(),
          targetPersonHash: `0x${"ab".repeat(32)}`,
        }),
      ).rejects.toThrow("The identity details or passphrase do not match the selected record.");
    });
    expect(mocks.zkWorkerCall).not.toHaveBeenCalled();
  });

  it.each(["reset", "unmount"] as const)(
    "does not start a proof when identity derivation returns after %s",
    async (cancel) => {
      const identity = deferred<typeof identityResult>();
      mocks.cryptoWorkerCall.mockReturnValue(identity.promise);
      const hook = renderHook(() => useMintDisclosureProof());
      let pending!: Promise<unknown>;
      act(() => {
        pending = hook.result.current.generateDisclosureProof(proofArgs());
      });
      const rejected = expect(pending).rejects.toMatchObject({ code: "ARCHIVE_PREVIEW_REJECTED" });
      act(() => {
        if (cancel === "reset") hook.result.current.reset();
        else hook.unmount();
      });
      await act(async () => {
        identity.resolve(identityResult);
        await rejected;
      });
      expect(mocks.zkWorkerCall).not.toHaveBeenCalled();
      expect(mocks.formatGroth16ProofForContract).not.toHaveBeenCalled();
      if (cancel === "reset") expect(hook.result.current.proofStep).toBe("");
    },
  );

  it.each(["reset", "unmount"] as const)(
    "does not verify a generated proof returned after %s",
    async (cancel) => {
      const generation = deferred<typeof generatedProof>();
      mocks.zkWorkerCall.mockImplementation((method: string) => {
        if (method === "generateMintDisclosureProof") return generation.promise;
        return Promise.resolve({ ok: true });
      });
      const hook = renderHook(() => useMintDisclosureProof());
      let pending!: Promise<unknown>;
      act(() => {
        pending = hook.result.current.generateDisclosureProof(proofArgs());
      });
      const rejected = expect(pending).rejects.toMatchObject({ code: "ARCHIVE_PREVIEW_REJECTED" });
      await waitFor(() => expect(hook.result.current.proofStep).toBe("generating"));
      act(() => {
        if (cancel === "reset") hook.result.current.reset();
        else hook.unmount();
      });
      await act(async () => {
        generation.resolve(generatedProof);
        await rejected;
      });
      expect(mocks.zkWorkerCall).toHaveBeenCalledTimes(1);
      expect(mocks.formatGroth16ProofForContract).not.toHaveBeenCalled();
      if (cancel === "reset") expect(hook.result.current.proofStep).toBe("");
    },
  );

  it("keeps a newer proof's result when an old verification finishes later", async () => {
    const verification = deferred<{ ok: boolean }>();
    let verifications = 0;
    mocks.zkWorkerCall.mockImplementation((method: string) => {
      if (method === "generateMintDisclosureProof") return Promise.resolve(generatedProof);
      if (++verifications === 1) return verification.promise;
      return Promise.resolve({ ok: true });
    });
    const { result } = renderHook(() => useMintDisclosureProof());
    let previous!: Promise<unknown>;
    act(() => {
      previous = result.current.generateDisclosureProof(proofArgs());
    });
    const rejected = expect(previous).rejects.toMatchObject({ code: "ARCHIVE_PREVIEW_REJECTED" });
    await waitFor(() => expect(result.current.proofStep).toBe("verifying"));
    act(() => result.current.reset());
    await act(async () => {
      await result.current.generateDisclosureProof(proofArgs());
    });
    expect(result.current.proofStep).toBe("verified");
    await act(async () => {
      verification.resolve({ ok: false });
      await rejected;
    });
    expect(result.current.proofStep).toBe("verified");
    expect(mocks.formatGroth16ProofForContract).toHaveBeenCalledTimes(1);
  });
});
