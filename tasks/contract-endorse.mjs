import { executeChainTransaction } from "@deepfamily/chain-client";
import { task } from "hardhat/config";
import { ArgumentType } from "hardhat/types/arguments";
import { ensureIntegratedSystem } from "../hardhat/integratedDeployment.mjs";

// Fee is paid in DeepFamilyToken equal to recentReward(), requiring ERC20 allowance

const action = async (args, hre) => {
  const connection = await hre.network.create();
  const { ethers } = connection;
  const signer = (await ethers.getSigners())[0];
  const signerAddr = await signer.getAddress();
  const { deepFamily, token } = await ensureIntegratedSystem(connection, {
    artifacts: hre.artifacts,
  });
  const deepAddr = (deepFamily.target || deepFamily.address).toLowerCase();

  const versionIndex = Number(args.vindex);
  const tokenId = BigInt(args.tokenid ?? 0);
  if (tokenId < 0n || tokenId > ethers.MaxUint256) throw new Error("tokenid must be a uint256");
  if (!Number.isInteger(versionIndex) || versionIndex <= 0) {
    throw new Error("vindex must be a positive integer starting from 1");
  }

  // Existence / bounds check (prevents confusing InvalidVersionIndex revert on fresh network)
  const totalVersions = await deepFamily.personVersionsCount(args.person);
  if (versionIndex > totalVersions) {
    throw new Error(
      `Version index ${versionIndex} out of range (total=${totalVersions}). Did you add the person on this network / use --network localhost?`,
    );
  }

  // Read current fee (recentReward)
  let fee = await token.recentReward();
  fee = BigInt(fee);

  // Handle allowance if fee > 0
  if (fee > 0n) {
    const deepFamilyAddr = deepFamily.target || deepFamily.address;
    const allowance = await token.allowance(signerAddr, deepFamilyAddr);
    if (allowance < fee) {
      if (String(args.autoapprove).toLowerCase() === "true") {
        const multiplier = BigInt(Number(args.approvebuffer) || 1);
        const approveAmount = fee * multiplier;
        await executeChainTransaction({
          provider: ethers.provider,
          send: () => token.approve(deepFamilyAddr, approveAmount),
          label: "endorsement-approve",
        });
      } else {
        throw new Error(
          `Insufficient allowance (${allowance}) < fee (${fee}). Re-run with --autoapprove true or manually approve.`,
        );
      }
    }
  }

  const { receipt, transactionHash } = await executeChainTransaction({
    provider: ethers.provider,
    send: () => deepFamily.endorseVersionAtFee(args.person, versionIndex, tokenId, fee),
    label: "endorse-version",
  });

  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== deepAddr) continue;
    const parsed = deepFamily.interface.parseLog(log);
    if (parsed?.name !== "PersonVersionEndorsed") continue;
    const { tokenId, recipient, recipientShare, endorsementFee } = parsed.args;
    console.log(`Endorsed version ${versionIndex}, selected NFT ${tokenId}, fee ${ethers.formatUnits(endorsementFee)} DEEP`);
    if (recipientShare > 0n) console.log(`Paid ${ethers.formatUnits(recipientShare)} DEEP to ${recipient}`);
    break;
  }
  return { receipt, transactionHash };
};

export default task(
  "endorse",
  "Endorse a person version (uses DeepFamilyToken recentReward as fee)",
)
  .addOption({
    name: "person",
    description: "Person hash (bytes32)",
    type: ArgumentType.STRING_WITHOUT_DEFAULT,
    defaultValue: undefined,
  })
  .addOption({
    name: "vindex",
    description: "Version index (starting from 1)",
    type: ArgumentType.STRING_WITHOUT_DEFAULT,
    defaultValue: undefined,
  })
  .addOption({
    name: "tokenid",
    description: "Selected NFT ID (0 pays the version contributor)",
    type: ArgumentType.STRING,
    defaultValue: "0",
  })
  .addOption({
    name: "autoapprove",
    description: "If set to true, auto approve required token allowance",
    type: ArgumentType.STRING,
    defaultValue: "true",
  })
  .addOption({
    name: "approvebuffer",
    description: "Extra allowance multiplier (e.g. 2 = approve 2x fee)",
    type: ArgumentType.STRING,
    defaultValue: "1",
  })
  .setAction(() => Promise.resolve({ default: action }))
  .build();
