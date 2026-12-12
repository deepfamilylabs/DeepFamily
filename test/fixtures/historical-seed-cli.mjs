import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import { ethers } from "ethers";
import seedHelpers from "../../lib/seedHelpers.js";

const entry = new URL("../../scripts/seed-historical.mjs", import.meta.url);
const signer = { address: "0x00000000000000000000000000000000000000aa" };
const contract = {
  target: ethers.ZeroAddress,
  connect() { return this; },
  getAddress: async () => ethers.ZeroAddress,
  allowance: async () => 1n,
  personVersionAt: async (personHash, index) => ({
    personHash,
    versionIndex: BigInt(index + 1),
    fatherHash: personHash === ethers.id("Conflict") ? ethers.id("Other parent") : ethers.ZeroHash,
    fatherVersionIndex: 0n,
    motherHash: ethers.ZeroHash,
    motherVersionIndex: 0n,
  }),
  storyState: async (tokenId) => ({ totalRecords: 0n, isSealed: tokenId === 43 }),
};

export default { network: { create: async () => ({ ethers }) } };
export const resolveHistoricalSeedSigner = async () => signer;
export const ensureIntegratedSystem = async () => ({
  deepFamily: contract, deepFamilyReader: contract, token: contract, archive: contract,
});

// Only substitute dependencies in the CLI subprocess. Run its actual file loop and exit path.
if (process.argv[1] === fileURLToPath(entry)) {
  registerHooks({
    resolve(specifier, context, next) {
      if (context.parentURL === entry.href && [
        "hardhat", "../hardhat/integratedDeployment.mjs", "./lib/seedSigner.mjs",
      ].includes(specifier)) {
        return { url: import.meta.url, shortCircuit: true };
      }
      return next(specifier, context);
    },
  });
  seedHelpers.computePersonHash = async ({ personData }) => ethers.id(personData.fullName);
  seedHelpers.getPersonProgress = async () => ({ exists: true, totalVersions: 1, tokenId: 0 });
  seedHelpers.endorseVersion = async ({ personHash }) => {
    if (personHash === ethers.id("EndorseFailure")) throw new Error("endorsement rejected");
    if (personHash === ethers.id("Resumed")) throw new Error("AlreadyEndorsed");
    return { transactionHash: "0x1234", fee: 0n };
  };
  seedHelpers.mintPersonVersionNFT = async ({ personHash }) => {
    if (personHash === ethers.id("MintFailure")) throw new Error("mint rejected");
    return { tokenId: personHash === ethers.id("Sealed") ? 43n : 42n };
  };
}
