import { describe, expect, it } from "vitest";
import { ethers } from "ethers";
import { getChainErrorDetails, normalizeChainError, restoreChainError, serializeChainError, withConfirmedTransaction } from "@deepfamily/chain-client";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import DeepFamily from "../../../../abi/DeepFamily.json";
import {
  ERROR_SELECTOR_MAP,
  extractRevertReason,
  getFriendlyError,
  getFriendlyErrorMessage,
  isArchivePreviewRejected,
  normalizeErrorToError,
  normalizeFriendlyError,
  resolveErrorReason,
  summarizeErrorForDev,
} from "..";

const passthroughT = (_key: string, fallback?: string) => fallback ?? _key;

const selectorOf = (signature: string) => ethers.id(signature).slice(0, 10);
const encodeStandardError = (reason: string) =>
  `0x08c379a0${ethers.AbiCoder.defaultAbiCoder().encode(["string"], [reason]).slice(2)}`;
const encodePanic = (code: bigint) =>
  `0x4e487b71${ethers.AbiCoder.defaultAbiCoder().encode(["uint256"], [code]).slice(2)}`;

const collectLocalContractErrors = () => {
  const contractsRoot = path.resolve(process.cwd(), "../contracts");
  const out: Array<{ name: string; selector: string; signature: string; file: string }> = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
        continue;
      }
      if (!entry.name.endsWith(".sol")) continue;
      const source = fs.readFileSync(fullPath, "utf8");
      for (const match of source.matchAll(/\berror\s+([A-Za-z_]\w*)\s*\(([^)]*)\)\s*;/g)) {
        const [, name, params] = match;
        const types = params.trim()
          ? params
              .split(",")
              .map((part) => part.trim().split(/\s+/)[0])
              .join(",")
          : "";
        const signature = `${name}(${types})`;
        out.push({
          name,
          selector: selectorOf(signature),
          signature,
          file: path.relative(contractsRoot, fullPath),
        });
      }
    }
  };
  walk(contractsRoot);
  return out;
};

describe("errors", () => {
  it.each(["eth_requestAccounts", "eth_estimateGas", "eth_sendTransaction"])(
    "identifies an unauthorized %s request without exposing its parameters",
    (method) => {
      const error = Object.assign(new Error("could not coalesce error"), {
        code: "UNKNOWN_ERROR",
        info: {
          error: { code: 4100, message: "Unauthorized" },
          payload: { method, params: [{ data: "private-calldata", witness: "private-witness" }] },
        },
      });
      const friendly = getFriendlyError(normalizeChainError(error), passthroughT as any);
      expect(friendly).toMatchObject({
        type: "WALLET_UNAUTHORIZED",
        details: `Wallet request: ${method}`,
      });
      expect(JSON.stringify(friendly)).not.toContain("private-");
    },
  );

  it("does not display an arbitrary method from an unauthorized RPC payload", () => {
    const error = {
      code: 4100,
      info: { payload: { method: "private-secret-method", params: ["private-params"] } },
    };
    const friendly = getFriendlyError(error, passthroughT as any);
    expect(friendly.details).toBe(friendly.message);
    expect(JSON.stringify(friendly)).not.toContain("private-");
  });

  it("keeps one canonical contract across the UI conversion entry points", () => {
    const raw = normalizeChainError(Object.assign(new Error("RPC unavailable"), {
      code: "NETWORK_ERROR",
      request: { data: "private calldata" },
      witness: { secret: "private witness" },
    }), { operation: "estimate" });
    const expected = { category: "network", operation: "estimate", code: "NETWORK_ERROR", retryable: true };
    const friendly = getFriendlyError(raw, passthroughT as any);
    const normalized = normalizeErrorToError(raw, passthroughT as any);
    for (const converted of [friendly, normalizeFriendlyError(raw, passthroughT as any), normalized]) {
      expect(converted.chainError).toEqual(expected);
      expect(converted).toMatchObject({ category: "network", operation: "estimate", retryable: true });
      expect(converted).not.toHaveProperty("request");
      expect(converted).not.toHaveProperty("witness");
    }
    expect(getChainErrorDetails(normalized)).toEqual(expected);
    expect(getFriendlyErrorMessage(raw, passthroughT as any, "Operation failed")).toBe(friendly.message);
  });

  it("uses translated fallbacks when a foreign rejection has no diagnostic", () => {
    const error = normalizeChainError(null, { operation: "read" });
    expect(getFriendlyErrorMessage(error, passthroughT as any, "Modules unavailable", { preferDetailsForUnknown: true })).toBe("Modules unavailable");
  });

  it("lets domains select wording while retaining a confirmed transaction's classification", () => {
    const transactionHash = `0x${"34".repeat(32)}`;
    const raw = withConfirmedTransaction(Object.assign(new Error("RPC unavailable"), { code: "NETWORK_ERROR" }), transactionHash, "read");
    const friendly = normalizeFriendlyError(raw, passthroughT as any, { message: "Refresh the confirmed result." });
    expect(friendly).toMatchObject({
      message: "Refresh the confirmed result.",
      category: "verification", operation: "read", transactionHash, transactionConfirmed: true,
      verificationFailure: "read", retryable: false,
    });
    expect(friendly.chainError).toEqual(getChainErrorDetails(raw));
  });

  it("resolves DuplicateVersion from nested Hardhat revert data", () => {
    const error = {
      code: "CALL_EXCEPTION",
      info: {
        error: {
          data: {
            message:
              "VM Exception while processing transaction: reverted with custom error 'DuplicateVersion()'",
            data: "0x2872d6ce",
          },
        },
      },
    };

    expect(resolveErrorReason(error)).toBe("DuplicateVersion");
    expect(getFriendlyError(error, passthroughT as any).type).toBe("DuplicateVersion");
  });

  it("resolves custom error names from top-level provider messages", () => {
    const error = {
      code: "CALL_EXCEPTION",
      shortMessage:
        "execution reverted: VM Exception while processing transaction: reverted with custom error 'DuplicateVersion()'",
    };

    expect(resolveErrorReason(error)).toBe("DuplicateVersion");
  });

  it("resolves nested rpc errors stored on non-enumerable Error properties", () => {
    const error = new Error("missing revert data");
    (error as any).code = "CALL_EXCEPTION";
    Object.defineProperty(error, "info", {
      enumerable: false,
      value: {
        error: {
          code: -32603,
          message: "Internal error",
          data: {
            message:
              "VM Exception while processing transaction: reverted with custom error 'DuplicateVersion()'",
            data: "0x2872d6ce",
          },
        },
      },
    });

    expect(resolveErrorReason(error)).toBe("DuplicateVersion");
    expect(getFriendlyError(error, passthroughT as any).message).toBe(
      "This relationship is already registered.",
    );
  });

  it("summarizes non-enumerable rpc error details for dev logging", () => {
    const error = new Error("missing revert data");
    (error as any).code = "CALL_EXCEPTION";
    Object.defineProperty(error, "info", {
      enumerable: false,
      value: {
        error: {
          code: -32603,
          message: "Internal error",
          data: {
            message:
              "VM Exception while processing transaction: reverted with custom error 'DuplicateVersion()'",
            data: "0x2872d6ce",
          },
        },
      },
    });

    expect(summarizeErrorForDev(error)).toMatchObject({
      code: "CALL_EXCEPTION",
      "info.error.code": -32603,
      "info.error.message": "Internal error",
      "info.error.data.message":
        "VM Exception while processing transaction: reverted with custom error 'DuplicateVersion()'",
      "info.error.data.data": "0x2872d6ce",
    });
  });

  it("uses contract.parseError when available", () => {
    const contract = {
      interface: {
        parseError: (data: string) => {
          if (data === "0x2872d6ce") return { name: "DuplicateVersion" };
          throw new Error("unknown");
        },
      },
    };
    const error = {
      error: {
        data: {
          data: "0x2872d6ce",
        },
      },
    };

    expect(extractRevertReason(contract, error)).toBe("DuplicateVersion");
  });

  it("keeps selector-map coverage for DuplicateVersion", () => {
    expect(ERROR_SELECTOR_MAP["0x2872d6ce"]).toBe("DuplicateVersion");
  });

  it("identifies an ERC20 balance revert even when the pool ABI cannot decode it", () => {
    const tokenInterface = new ethers.Interface([
      "error ERC20InsufficientBalance(address sender, uint256 balance, uint256 needed)",
    ]);
    const data = tokenInterface.encodeErrorResult("ERC20InsufficientBalance", [
      "0x327C01dA6Da9A6818805cadB9eA8d62B10c20000",
      0n,
      ethers.parseUnits("1000", 18),
    ]);
    const error = {
      code: "CALL_EXCEPTION",
      action: "estimateGas",
      shortMessage: "execution reverted (unknown custom error)",
      info: { error: { code: -32603, data } },
    };

    expect(data.slice(0, 10)).toBe("0xe450d38c");
    expect(resolveErrorReason({ data })).toBe("ERC20InsufficientBalance");
    expect(resolveErrorReason(error)).toBe("ERC20InsufficientBalance");
    expect(getFriendlyError(error, passthroughT as any)).toMatchObject({
      type: "ERC20InsufficientBalance",
      message: "Insufficient token balance for this transaction.",
    });
  });

  it("distinguishes a named token balance error from insufficient gas funds", () => {
    expect(resolveErrorReason(new Error("ERC20InsufficientBalance(sender, 0, 1000)"))).toBe(
      "ERC20InsufficientBalance",
    );
    expect(resolveErrorReason(new Error("insufficient funds for gas * price + value"))).toBe(
      "INSUFFICIENT_FUNDS",
    );
  });

  it.each([undefined, "require(false)"])(
    "keeps empty revert data readable with a cached reason of %s",
    (cachedReason) => {
      const calldata = `0xbbbe9818${"ab".repeat(1000)}`;
      const error = Object.assign(ethers.makeError(
        "execution reverted (no data present; likely require(false) occurred",
        "CALL_EXCEPTION",
        {
          action: "estimateGas",
          data: "0x",
          reason: "require(false)",
          transaction: { to: ethers.ZeroAddress, data: calldata },
          invocation: null,
          revert: null,
        },
      ), { __dfDecodedReason: cachedReason });
      const t = (key: string, fallback?: string) =>
        key === "errors.contractError.CALL_EXCEPTION" ? "合约校验未通过。" : fallback ?? key;

      expect(resolveErrorReason(error)).toBe("CALL_EXCEPTION");
      expect(getFriendlyErrorMessage(error, t as any, "操作失败")).toBe("合约校验未通过。");
      expect(getFriendlyError(error, t as any).details).not.toContain(calldata);
    },
  );

  it("maps rejected direct transfers without assuming the native currency is ETH", () => {
    const selector = selectorOf("DirectNativeCurrencyNotAccepted()");

    expect(selector).toBe("0x28926207");
    expect(ERROR_SELECTOR_MAP[selector]).toBe("DirectNativeCurrencyNotAccepted");
    expect(resolveErrorReason({ data: selector })).toBe("DirectNativeCurrencyNotAccepted");
  });

  it("maps governance and multisig custom errors by their exact selectors", () => {
    const expected = [
      ["InvalidGovernanceDelay()", "0x5bb5c7d1", "InvalidGovernanceDelay"],
      ["InvalidGovernanceMultisig()", "0x49b8423a", "InvalidGovernanceMultisig"],
      ["InvalidTreasuryToken()", "0x666b4c14", "InvalidTreasuryToken"],
      ["InvalidTreasuryRecipient()", "0x7ed64517", "InvalidTreasuryRecipient"],
      ["NotOwner()", "0x30cd7471", "NotOwner"],
      ["AlreadyApproved()", "0x101f817a", "AlreadyApproved"],
      ["TransactionAlreadyExecuted()", "0xdb5e659b", "TransactionAlreadyExecuted"],
      ["TransactionFailed()", "0xbf961a28", "TransactionFailed"],
    ] as const;

    for (const [signature, selector, name] of expected) {
      expect(selectorOf(signature)).toBe(selector);
      expect(ERROR_SELECTOR_MAP[selector]).toBe(name);
    }
  });

  it("covers compiled DeepFamily ABI custom errors and local Solidity custom errors", () => {
    const abiErrors = DeepFamily.abi
      .filter((item: any) => item.type === "error")
      .map((item: any) => ({
        name: item.name,
        selector: selectorOf(
          `${item.name}(${(item.inputs || []).map((input: any) => input.type).join(",")})`,
        ),
        signature: `${item.name}(${(item.inputs || []).map((input: any) => input.type).join(",")})`,
        file: "frontend/src/abi/DeepFamily.json",
      }));
    const allErrors = [...abiErrors, ...collectLocalContractErrors()];
    const missing = allErrors.filter((item) => ERROR_SELECTOR_MAP[item.selector] !== item.name);

    expect(missing).toEqual([]);
  });

  it("decodes standard Error(string) revert data before falling back to selector names", () => {
    const error = {
      code: "CALL_EXCEPTION",
      data: encodeStandardError("DuplicateVersion"),
    };

    expect(resolveErrorReason(error)).toBe("DuplicateVersion");
    expect(getFriendlyError(error, passthroughT as any).message).toBe(
      "This relationship is already registered.",
    );
  });

  it("classifies Solidity panic data without treating it as an unknown selector", () => {
    const error = {
      code: "CALL_EXCEPTION",
      data: encodePanic(0x11n),
    };

    expect(resolveErrorReason(error)).toBe("EVM_PANIC");
    expect(getFriendlyError(error, passthroughT as any).message).toBe(
      "Contract execution hit a Solidity panic.",
    );
  });

  it("prefers precise out-of-gas classification over generic gas errors", () => {
    expect(resolveErrorReason({ message: "execution reverted: out of gas" })).toBe("OUT_OF_GAS");
  });

  it("normalizes wallet pending requests through the shared parser", () => {
    const error = Object.assign(new Error("request already pending"), { code: -32002 });
    const friendly = normalizeFriendlyError(error, passthroughT as any);

    expect(friendly.type).toBe("WALLET_REQUEST_PENDING");
    expect(friendly.retryable).toBe(true);
    expect(getFriendlyErrorMessage(error, passthroughT as any, "fallback")).toContain(
      "pending request",
    );
  });

  it("explains a local-chain nonce mismatch in both transaction flows", () => {
    const error = Object.assign(new Error("could not coalesce error"), {
      code: "UNKNOWN_ERROR",
      info: {
        error: {
          code: -32603,
          message:
            "RPC 0x7a69 Custom eth_sendRawTransaction: Nonce too high. Expected nonce to be 1344 but got 1353. Note that transactions can't be queued when automining.",
        },
      },
    });
    const t = (key: string, fallback?: string) =>
      key === "errors.contractError.LOCAL_NONCE_TOO_HIGH"
        ? "重置本地网络的 nonce 数据"
        : (fallback ?? key);

    expect(resolveErrorReason(error)).toBe("LOCAL_NONCE_TOO_HIGH");
    expect(getFriendlyError(error, t as any)).toMatchObject({
      type: "LOCAL_NONCE_TOO_HIGH",
      message: "重置本地网络的 nonce 数据",
    });
    expect(resolveErrorReason(new Error("Nonce too high. Expected nonce 4 but got 5"))).toBe(
      "NONCE_TOO_HIGH",
    );
  });

  it("explains a reused nonce without showing the raw approval transaction", () => {
    const error = {
      code: "NONCE_EXPIRED",
      message: "nonce has already been used",
      transaction: { data: "0x095ea7b3", from: "0x327c01da6da9a6818805cadb9ea8d62b10c20000" },
      info: {
        error: {
          code: -32603,
          message:
            "RPC 0x7a69 Custom eth_sendRawTransaction: Nonce too low. Expected nonce to be 1346 but got 1345. Note that transactions can't be queued when automining.",
        },
      },
    };

    expect(resolveErrorReason(error)).toBe("LOCAL_NONCE_TOO_LOW");
    expect(getFriendlyError(error, passthroughT as any)).toMatchObject({
      type: "LOCAL_NONCE_TOO_LOW",
      message:
        "The wallet reused a transaction nonce already consumed on the local chain. Refresh the page and retry.",
    });
    expect(
      resolveErrorReason({ code: "NONCE_EXPIRED", message: "nonce has already been used" }),
    ).toBe("NONCE_EXPIRED");
    expect(resolveErrorReason(new Error("Nonce too low. Expected nonce 6 but got 5"))).toBe(
      "NONCE_EXPIRED",
    );
  });

  it("normalizes standard EIP-1193 wallet error codes", () => {
    expect(resolveErrorReason({ code: 4100 })).toBe("WALLET_UNAUTHORIZED");
    expect(resolveErrorReason({ code: 4200 })).toBe("WALLET_METHOD_UNSUPPORTED");
    expect(resolveErrorReason({ code: 4900 })).toBe("WALLET_DISCONNECTED");
    expect(resolveErrorReason({ code: 4901 })).toBe("WALLET_CHAIN_DISCONNECTED");
    expect(resolveErrorReason({ code: 4902 })).toBe("WALLET_CHAIN_NOT_ADDED");
  });

  it.each([
    [4100, "WALLET_UNAUTHORIZED"],
    [4200, "WALLET_METHOD_UNSUPPORTED"],
    [4900, "WALLET_DISCONNECTED"],
    [4901, "WALLET_CHAIN_DISCONNECTED"],
    [4902, "WALLET_CHAIN_NOT_ADDED"],
  ])("keeps nested wallet code %s consistent with its UI presentation", (code, reason) => {
    const error = normalizeChainError(Object.assign(new Error("could not coalesce error"), {
      code: "UNKNOWN_ERROR", info: { error: { code } },
    }), { operation: "submit" });
    expect(normalizeFriendlyError(error, passthroughT as any)).toMatchObject({
      type: reason, reason, category: "wallet", operation: "submit",
      chainError: { category: "wallet", code },
    });
  });

  it("translates a wallet scope change without replacing its canonical classification", () => {
    const error = normalizeChainError(Object.assign(new Error("Wallet scope changed"), {
      code: "CHAIN_WALLET_SCOPE_CHANGED",
    }), { category: "wallet", operation: "submit" });
    const t = (key: string, fallback?: string) => key === "archive.errors.walletScopeChanged"
      ? "钱包网络或账户已变化，请重新确认交易。" : fallback ?? key;
    expect(normalizeFriendlyError(error, t as any)).toMatchObject({
      message: "钱包网络或账户已变化，请重新确认交易。",
      type: "CHAIN_WALLET_SCOPE_CHANGED", category: "wallet", operation: "submit", retryable: false,
    });
  });

  it("retains replacement cancellation wording after the safe Worker error round trip", () => {
    const error = restoreChainError(serializeChainError(Object.assign(new Error("replaced"), {
      code: "TRANSACTION_REPLACEMENT_CANCELLED",
    }), "Transaction tracking stopped"));
    expect(normalizeFriendlyError(error, passthroughT as any)).toMatchObject({
      type: "TRANSACTION_REPLACEMENT_CANCELLED", category: "cancelled",
      message: "The transaction was cancelled or replaced by another call. Check its result before submitting again.",
    });
  });

  it.each([
    ["ethers", { code: "ACTION_REJECTED", info: { error: { code: 4001 } } }],
    ["provider", { code: 4001 }],
    ["nested provider", { info: { error: { code: 4001 } } }],
    ["nested error", { error: { code: 4001 } }],
    ["nested cause", { cause: { code: 4001 } }],
  ] as const)("shows a localized cancellation for a %s rejection despite its generic reason", (_label, fields) => {
    const calldata = "0xf89a687a00000000000000000000000000000000000000000000000000000000";
    const error = Object.assign(
      new Error(`user rejected action (action="sendTransaction", reason="rejected", data="${calldata}")`),
      fields,
      {
        action: "sendTransaction",
        reason: "rejected",
        info: {
          ...("info" in fields ? fields.info : {}),
          payload: {
            method: "eth_sendTransaction",
            params: [{ data: calldata }],
          },
        },
      },
    );
    const localizedT = (key: string, fallback?: string) =>
      key === "errors.contractError.USER_REJECTED" ? "交易已取消。" : fallback ?? key;

    expect(resolveErrorReason(error)).toBe("USER_REJECTED");
    expect(getFriendlyError(error, localizedT as any)).toMatchObject({
      type: "USER_REJECTED",
      reason: "USER_REJECTED",
      message: "交易已取消。",
      details: "交易已取消。",
      category: "cancelled",
      retryable: false,
    });
    expect(getFriendlyErrorMessage(error, localizedT as any, "提交失败")).toBe("交易已取消。");
  });

  it("keeps explicit wallet rejection codes ahead of a cached generic decode", () => {
    expect(resolveErrorReason({
      code: "ACTION_REJECTED",
      reason: "rejected",
      __dfDecodedReason: "rejected",
    })).toBe("USER_REJECTED");
  });

  it("bounds deep object scanning so unrelated nested payloads do not drive classification", () => {
    const error = {
      payload: {
        a: { b: { c: { d: { e: { f: { g: "user rejected the transaction" } } } } } },
      },
    };

    expect(resolveErrorReason(error)).toBeUndefined();
  });

  it("truncates unknown error details before returning them to the UI", () => {
    const error = new Error("x".repeat(2000));
    const friendly = getFriendlyError(error, passthroughT as any);

    expect(friendly.details.length).toBeLessThanOrEqual(1201);
  });

  it("converts parsed friendly errors back into typed Error instances", () => {
    const normalized = normalizeErrorToError(
      { code: "INSUFFICIENT_DEEP_BALANCE", message: "low DEEP" },
      passthroughT as any,
    );

    expect(normalized.message).toBe("Insufficient DEEP token balance for endorsement.");
    expect((normalized as any).type).toBe("INSUFFICIENT_DEEP_BALANCE");
    expect((normalized as any).code).toBe("INSUFFICIENT_DEEP_BALANCE");
  });
});

describe("Archive validation guidance", () => {
  it("retains public confirmation context without copying wallet or proof diagnostics", () => {
    const hash = `0x${"12".repeat(32)}`;
    const raw = withConfirmedTransaction(Object.assign(new Error("network unavailable"), {
      code: "NETWORK_ERROR", witness: { secret: "private witness" }, request: { data: "private calldata" },
    }), hash, "read");
    const normalized = normalizeErrorToError(raw, passthroughT as any);
    expect(normalized).toMatchObject({
      transactionHash: hash, transactionConfirmed: true, verificationFailure: "read", retryable: false,
    });
    expect(normalized).not.toHaveProperty("witness");
    expect(normalized).not.toHaveProperty("request");
  });

  it("preserves capacity guidance across service, flow and UI normalization", () => {
    const message =
      "Buffered archive gas exceeds the network transaction limit. Split the text into another logical story record.";
    const error = Object.assign(new Error(message), { code: "ARCHIVE_VALIDATION_FAILED" });
    const normalized = normalizeErrorToError(error, passthroughT as any);
    expect(normalized).toMatchObject({ code: "ARCHIVE_VALIDATION_FAILED", message });
    expect(getFriendlyErrorMessage(normalized, passthroughT as any, "Operation failed")).toBe(
      message,
    );
    expect(normalizeFriendlyError(normalized, passthroughT as any)).toMatchObject({
      message,
      retryable: false,
    });
  });

  it("tells a closed fee preview apart from a failure", () => {
    const error = Object.assign(new Error("Story seal cancelled before wallet request"), {
      code: "ARCHIVE_PREVIEW_REJECTED",
    });
    expect(isArchivePreviewRejected(error)).toBe(true);
    expect(isArchivePreviewRejected(normalizeErrorToError(error, passthroughT as any))).toBe(true);
    expect(
      isArchivePreviewRejected(
        Object.assign(new Error("x"), { code: "ARCHIVE_VALIDATION_FAILED" }),
      ),
    ).toBe(false);
  });

  it("shows the locale string an archive error names, guidance included", () => {
    const zh: Record<string, string> = {
      "archive.errors.gasLimitExceeded": "含缓冲的 Gas 超出网络单笔交易上限。{{guidance}}",
      "archive.errors.guidance.story": "请把文本拆分为另一条故事记录。",
    };
    const t = (key: string, fallback?: string, options?: Record<string, string>) =>
      (zh[key] ?? fallback ?? key).replace(/{{(\w+)}}/g, (_m, name) => options?.[name] ?? "");
    const error = Object.assign(new Error("Buffered archive gas exceeds the network limit."), {
      code: "ARCHIVE_VALIDATION_FAILED",
      i18n: {
        key: "archive.errors.gasLimitExceeded",
        guidanceKey: "archive.errors.guidance.story",
      },
    });
    const expected = "含缓冲的 Gas 超出网络单笔交易上限。请把文本拆分为另一条故事记录。";
    expect(getFriendlyError(error, t as any).message).toBe(expected);
    // Normalizing with the English translator must not lose the key for the UI.
    const normalized = normalizeErrorToError(error, passthroughT as any);
    expect(getFriendlyErrorMessage(normalized, t as any, "Operation failed")).toBe(expected);
  });

  it("has every archive error key the services name in both locales", () => {
    const src = path.resolve(fileURLToPath(import.meta.url), "../../../../..");
    const services = [
      "archiveTransaction",
      "sealStoryService",
      "addStoryRecordService",
      "mintBiographyTransaction",
    ]
      .map((name) =>
        fs.readFileSync(path.join(src, `domains/transactions/services/${name}.ts`), "utf8"),
      )
      .join("\n");
    const keys = new Set([...services.matchAll(/"(archive\.errors\.[\w.]+)"/g)].map((m) => m[1]));
    // Guidance keys are built from each `kind`, so read the kinds from the services themselves.
    const kinds = new Set(
      [...services.matchAll(/kind: ("\w+"(?:\s*\|\s*"\w+")*)/g)].flatMap((m) =>
        [...m[1].matchAll(/"(\w+)"/g)].map((k) => k[1].toLowerCase()),
      ),
    );
    expect([...kinds]).toEqual(expect.arrayContaining(["story", "mint", "version", "seal"]));
    for (const kind of kinds) keys.add(`archive.errors.guidance.${kind}`);
    expect(keys.size).toBeGreaterThan(8);
    for (const locale of ["en", "zh-CN"]) {
      const messages = JSON.parse(
        fs.readFileSync(path.join(src, `locales/${locale}/index.json`), "utf8"),
      );
      const missing = [...keys].filter(
        (key) =>
          typeof key.split(".").reduce((node: any, part) => node?.[part], messages) !== "string",
      );
      expect(missing, locale).toEqual([]);
    }
  });
});
