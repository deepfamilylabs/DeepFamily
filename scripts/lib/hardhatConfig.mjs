export const SOLIDITY_EVM_VERSION = "cancun";

// Creation bytecode writes 42 with TSTORE, reads it back with TLOAD and returns one word.
const TRANSIENT_STORAGE_PROBE = "0x602a60005d60005c60005260206000f3";
const PROBE_RESULT = `0x${"2a".padStart(64, "0")}`;

/** Probe the target RPC without persisting state or using a signer. */
export async function assertTransientStorageSupport(provider) {
  const message = "Target network did not verify EIP-1153 transient storage support";
  let result;
  try {
    result = await provider.call({ data: TRANSIENT_STORAGE_PROBE });
  } catch (cause) {
    throw new Error(message, { cause });
  }
  if (result !== PROBE_RESULT) throw new Error(message);
}

export const POSEIDON_LIBRARY_SOURCES = Object.freeze([
  "poseidon-solidity/PoseidonT3.sol",
  "poseidon-solidity/PoseidonT4.sol",
  "poseidon-solidity/PoseidonT5.sol",
  "poseidon-solidity/PoseidonT6.sol",
]);

export const DEFAULT_CONFLUX_RPC_URLS = Object.freeze({
  conflux: "https://evm.confluxrpc.com",
  confluxTestnet: "https://evmtestnet.confluxrpc.com",
});

const nonBlank = (value) => (typeof value === "string" ? value.trim() : "");

export const resolveConfluxRpcUrls = (env = process.env) => ({
  conflux: nonBlank(env.CONFLUX_RPC_URL) || DEFAULT_CONFLUX_RPC_URLS.conflux,
  confluxTestnet: nonBlank(env.CONFLUX_TESTNET_RPC_URL) || DEFAULT_CONFLUX_RPC_URLS.confluxTestnet,
});

export const resolveEthereumRpcUrls = (env = process.env) => {
  const infuraApiKey = nonBlank(env.INFURA_API_KEY);
  return {
    mainnet:
      nonBlank(env.ETHEREUM_MAINNET_RPC_URL) ||
      `https://mainnet.infura.io/v3/${infuraApiKey}`,
    sepolia:
      nonBlank(env.ETHEREUM_SEPOLIA_RPC_URL) ||
      `https://sepolia.infura.io/v3/${infuraApiKey}`,
  };
};

export const resolveProductionRpcUrl = (chainProfile, env = process.env) => {
  if (chainProfile?.id === "espace") return resolveConfluxRpcUrls(env).conflux;
  if (chainProfile?.id === "ethereum") return resolveEthereumRpcUrls(env).mainnet;
  throw new Error(`Unsupported production RPC profile: ${String(chainProfile?.id ?? "unknown")}`);
};
