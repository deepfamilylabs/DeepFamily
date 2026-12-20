import React, { createContext, useContext, useMemo, useState, useEffect, useCallback } from "react";
import { NETWORK_PRESETS } from "../../../shared/config";
import {
  getDefaultRootHash,
  getDefaultRootVersionIndex,
  getDefaultRpcUrl,
  getDefaultReaderAddress,
  getShieldedStateReadMode,
} from "../../../shared/config/env";
import { resolveEntryReaderForChain, resolveModuleAddresses } from "../services";
import type { ShieldedStateReadMode } from "../../../shared/config/shieldedStateReadMode";

type ConfigValues = {
  rpcUrl: string;
  contractAddress: string;
  readerAddress: string;
  tokenAddress: string;
  rootHash: string;
  rootVersionIndex: number;
  chainId: number;
  readonly stateReadMode: ShieldedStateReadMode;
};

type ConfigUpdates = Partial<Omit<ConfigValues, "stateReadMode">>;

export type AppConfig = ConfigValues & {
  update: (partial: ConfigUpdates) => void;
  reset: () => void;
  defaults: ConfigValues;
  moduleResolutionError: string | null;
  retryModuleResolution: () => void;
  rootHistory: string[];
  addRootToHistory: (hash: string) => void;
  removeRootFromHistory: (hash: string) => void;
  clearRootHistory: () => void;
};

const STORAGE_KEY = "ft:config";
const ROOT_HISTORY_KEY = "ft:rootHistory";
const ConfigContext = createContext<AppConfig | null>(null);

function getEnvDefaults(): ConfigValues {
  const rootVersionIndex = getDefaultRootVersionIndex();
  const rpcUrl = getDefaultRpcUrl();
  const readerAddress = getDefaultReaderAddress();
  const rootHash = getDefaultRootHash();

  const inferChainId = () => {
    if (!rpcUrl) return 0;
    const normalize = (v: string) => v.trim().toLowerCase().replace(/\/+$/, "");
    const normalizedRpc = normalize(rpcUrl);
    const matched = NETWORK_PRESETS.find((p) => normalize(p.rpcUrl) === normalizedRpc);
    if (matched) return matched.chainId;
    return 0;
  };
  return {
    rpcUrl,
    contractAddress: "",
    readerAddress,
    tokenAddress: "",
    rootHash,
    rootVersionIndex,
    chainId: inferChainId(),
    stateReadMode: getShieldedStateReadMode(),
  };
}

function loadStoredConfig(): Partial<ConfigValues> | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Partial<ConfigValues>) : null;
  } catch {
    return null;
  }
}

function normalizeStoredConfig(defaults: ConfigValues): ConfigValues {
  const stored = loadStoredConfig() || {};
  const merged = { ...defaults, ...stored };
  const chainId = Number(merged.chainId) || 0;

  return {
    ...merged,
    // The build's read strategy takes precedence over preferences from older builds.
    stateReadMode: defaults.stateReadMode,
    // Worked out from the chain on every boot, so a redeployment that rewrites
    // the environment is picked up rather than lost behind a saved address.
    // Chain 0 means the RPC matched no known network, and then the unsuffixed
    // env pair is all there is to go on — it describes exactly that one RPC.
    readerAddress: chainId
      ? resolveEntryReaderForChain(chainId, {
          envChainId: defaults.chainId,
          envReaderAddress: defaults.readerAddress,
        })
      : defaults.readerAddress,
    contractAddress: "",
    tokenAddress: "",
  };
}

/**
 * What the user chose, and nothing that was worked out from it.
 *
 * The three addresses are all derived — the reader from the chain, the other
 * two from the reader — so none of them are written here. A derived address
 * that outlives the deployment it came from is worse than no address at all:
 * a redeploy shifts every address, and the stale one usually still holds a
 * contract, just a different one, so the app reports a missing contract while
 * the environment it was told to use is perfectly correct.
 */
function persistConfig(next: ConfigValues): void {
  try {
    const { rpcUrl, rootHash, rootVersionIndex, chainId } = next;
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ rpcUrl, rootHash, rootVersionIndex, chainId }),
    );
  } catch {}
}

function sameAddress(a: string, b: string): boolean {
  return String(a || "").toLowerCase() === String(b || "").toLowerCase();
}

export function ConfigProvider({ children }: { children: React.ReactNode }) {
  const defaults = useMemo(() => getEnvDefaults(), []);
  const [state, setState] = useState<ConfigValues>(() => normalizeStoredConfig(defaults));
  const [moduleResolutionError, setModuleResolutionError] = useState<string | null>(null);
  const [resolutionAttempt, setResolutionAttempt] = useState(0);
  const retryModuleResolution = useCallback(() => {
    setModuleResolutionError(null);
    setResolutionAttempt((attempt) => attempt + 1);
  }, []);
  const [rootHistory, setRootHistory] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(ROOT_HISTORY_KEY);
      const arr = raw ? (JSON.parse(raw) as string[]) : [];
      const safeArr = Array.isArray(arr) ? arr.filter((v) => typeof v === "string") : [];
      // Ensure initial default/stored rootHash is included at first load
      const storedCfg = (() => {
        try {
          const r = localStorage.getItem(STORAGE_KEY);
          return r ? (JSON.parse(r) as Partial<ConfigValues>) : null;
        } catch {
          return null;
        }
      })();
      const initialRoot =
        storedCfg?.rootHash && typeof storedCfg.rootHash === "string"
          ? storedCfg.rootHash
          : getEnvDefaults().rootHash;
      if (typeof initialRoot === "string" && /^0x[a-fA-F0-9]{64}$/.test(initialRoot.trim())) {
        const normalized = initialRoot.trim();
        if (!safeArr.some((h) => h.toLowerCase() === normalized.toLowerCase())) {
          return [normalized, ...safeArr].slice(0, 20);
        }
      }
      return safeArr;
    } catch {
      return [];
    }
  });

  // Persist both the initial root and subsequent history changes.
  useEffect(() => {
    try {
      localStorage.setItem(ROOT_HISTORY_KEY, JSON.stringify(rootHistory));
    } catch {}
  }, [rootHistory]);

  useEffect(() => {
    const rpcUrl = state.rpcUrl.trim();
    const readerAddress = state.readerAddress.trim();
    if (!rpcUrl || !readerAddress) {
      setModuleResolutionError(null);
      return;
    }

    let cancelled = false;
    setModuleResolutionError(null);
    resolveModuleAddresses({
      rpcUrl,
      chainId: state.chainId,
      readerAddress,
    })
      .then((resolved) => {
        if (cancelled) return;
        setModuleResolutionError(null);
        setState((prev) => {
          if (prev.rpcUrl.trim() !== rpcUrl || prev.readerAddress.trim() !== readerAddress || prev.chainId !== state.chainId) {
            return prev;
          }
          const next = {
            ...prev,
            readerAddress: resolved.readerAddress,
            contractAddress: resolved.contractAddress,
            tokenAddress: resolved.tokenAddress,
          };
          if (
            sameAddress(prev.readerAddress, next.readerAddress) &&
            sameAddress(prev.contractAddress, next.contractAddress) &&
            sameAddress(prev.tokenAddress, next.tokenAddress)
          ) {
            return prev;
          }
          // A late probe only resolves derived addresses. Persisting this render's
          // preferences could overwrite a newer root selected in another tab.
          return next;
        });
      })
      .catch((error) => {
        if (cancelled) return;
        const message = error instanceof Error ? error.message : String(error);
        setModuleResolutionError(message);
        setState((prev) => {
          if (prev.rpcUrl.trim() !== rpcUrl || prev.readerAddress.trim() !== readerAddress || prev.chainId !== state.chainId) {
            return prev;
          }
          if (!prev.contractAddress && !prev.tokenAddress) {
            return prev;
          }
          return { ...prev, contractAddress: "", tokenAddress: "" };
        });
      });

    return () => {
      cancelled = true;
    };
  }, [state.rpcUrl, state.chainId, state.readerAddress, resolutionAttempt]);

  const addRootToHistory = useCallback((hash: string) => {
    const normalized = (hash || "").trim();
    if (!/^0x[a-fA-F0-9]{64}$/.test(normalized)) return;
    setRootHistory((prev) => {
      const next = [
        normalized,
        ...prev.filter((v) => v.toLowerCase() !== normalized.toLowerCase()),
      ].slice(0, 20);
      return next;
    });
  }, []);

  const removeRootFromHistory = useCallback((hash: string) => {
    setRootHistory((prev) => {
      const next = prev.filter((v) => v.toLowerCase() !== (hash || "").toLowerCase());
      return next;
    });
  }, []);

  const clearRootHistory = useCallback(() => {
    setRootHistory([]);
  }, []);

  const update = useCallback(
    (partial: ConfigUpdates) => {
      if (moduleResolutionError && (partial.readerAddress != null || partial.rpcUrl != null || partial.chainId != null))
        retryModuleResolution();
      setState((prev) => {
        const next = { ...prev, ...partial, stateReadMode: defaults.stateReadMode };
        if (
          !sameAddress(next.readerAddress, prev.readerAddress) ||
          next.rpcUrl !== prev.rpcUrl || next.chainId !== prev.chainId
        ) {
          next.contractAddress = "";
          next.tokenAddress = "";
        }
        try {
          persistConfig(next);
          if (partial.rootHash && /^0x[a-fA-F0-9]{64}$/.test(partial.rootHash.trim())) {
            // also record root history globally
            const normalized = partial.rootHash.trim();
            const currentRaw = localStorage.getItem(ROOT_HISTORY_KEY);
            let current: string[] = [];
            try {
              current = currentRaw ? (JSON.parse(currentRaw) as string[]) : [];
            } catch {
              current = [];
            }
            const nextList = [
              normalized,
              ...current.filter((v) => v.toLowerCase() !== normalized.toLowerCase()),
            ].slice(0, 20);
            try {
              localStorage.setItem(ROOT_HISTORY_KEY, JSON.stringify(nextList));
            } catch {}
            // reflect in state
            setRootHistory(nextList);
          }
        } catch {}
        return next;
      });
    },
    [defaults.stateReadMode, moduleResolutionError, retryModuleResolution],
  );

  const reset = useCallback(() => {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {}
    setState(getEnvDefaults());
    retryModuleResolution();
  }, [retryModuleResolution]);

  const value = useMemo<AppConfig>(
    () => ({
      ...state,
      update,
      reset,
      defaults,
      moduleResolutionError,
      retryModuleResolution,
      rootHistory,
      addRootToHistory,
      removeRootFromHistory,
      clearRootHistory,
    }),
    [
      state,
      defaults,
      moduleResolutionError,
      retryModuleResolution,
      rootHistory,
      update,
      reset,
      addRootToHistory,
      removeRootFromHistory,
      clearRootHistory,
    ],
  );

  return <ConfigContext.Provider value={value}>{children}</ConfigContext.Provider>;
}

export function useConfig() {
  const ctx = useContext(ConfigContext);
  if (!ctx) throw new Error("useConfig must be used within ConfigProvider");
  return ctx;
}
