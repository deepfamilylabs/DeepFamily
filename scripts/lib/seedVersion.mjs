import { computeVersionHash } from "@deepfamily/protocol-core";

export function requireHistoricalVersion(version, expected) {
  if (version.versionIndex !== 1n) {
    throw new Error(
      `Historical import requires version 1 of ${expected.personHash}, got version ${version.versionIndex}`,
    );
  }
  if (computeVersionHash(version) !== computeVersionHash(expected)) {
    throw new Error(`Version 1 of ${expected.personHash} does not match the source family relationships`);
  }
  return Number(version.versionIndex);
}

export function readHistoricalVersionReceipt(deepFamily, result, signer, expected) {
  const { receipt, transactionHash } = result;
  if (receipt?.status !== 1 || receipt.hash.toLowerCase() !== transactionHash.toLowerCase()) {
    throw new Error(`Mismatched addPersonVersion receipt for ${transactionHash}`);
  }
  const proxy = (deepFamily.target || deepFamily.address).toLowerCase();
  const events = receipt.logs
    .filter((log) => log.address.toLowerCase() === proxy)
    .map((log) => deepFamily.interface.parseLog(log));
  const added = events.filter((event) => event?.name === "PersonVersionAdded");
  if (added.length !== 1 || added[0].args.addedBy.toLowerCase() !== signer.address.toLowerCase()) {
    throw new Error(`Expected one PersonVersionAdded event from the seed signer in ${transactionHash}`);
  }
  const version = requireHistoricalVersion(added[0].args, expected);
  const reward = events.find((event) => event?.name === "TokenRewardDistributed");
  return { version, rewardAmount: reward?.args.reward ?? null };
}
