import hre from "hardhat";
import {
  deployImplementation,
  assertImplementationMatchesArtifact,
} from "../tasks/lib/timelockUpgrade.mjs";
import {
  buildImplementationVerificationCommand,
  connectionNetworkName,
} from "../tasks/lib/explorerVerification.mjs";

// Only deploy a candidate. Governance activates it separately via setArtworkRenderer.
const connection = await hre.network.create();
const { ethers } = connection;
const [signer] = await ethers.getSigners();
if (!signer) throw new Error("No deployer configured for this network");

const contractName = "NFTArtworkRenderer";
const artifact = await hre.artifacts.readArtifact(contractName);
const address = await deployImplementation(connection, ethers, signer, {}, contractName);
console.log(`Deployed ${contractName} candidate at ${address}. The active renderer is unchanged.`);
await assertImplementationMatchesArtifact({
  connection,
  ethers,
  hre,
  contractName,
  implementation: address,
});
console.log(
  buildImplementationVerificationCommand({
    networkName: connectionNetworkName(connection),
    sourceName: artifact.sourceName,
    contractName,
    implementation: address,
  }),
);
