import { SHIELDED_DEPLOYMENT_CIRCUITS } from "../../scripts/lib/zkDeploymentCatalog.mjs";

/** Configure only the generated verifier routes exercised by an isolated fixture. */
export async function deployUnifiedVerifierAdapter(hre, verifiers = {}) {
  const addressOf = async (contract) =>
    contract?.getAddress ? contract.getAddress() : (contract ?? hre.ethers.ZeroAddress);
  const adapter = await hre.ethers.deployContract("Groth16VerifierAdapter", [
    await addressOf(verifiers.person),
    await addressOf(verifiers.disclosure),
    await Promise.all(Object.keys(SHIELDED_DEPLOYMENT_CIRCUITS).map((route) => addressOf(verifiers[route]))),
  ]);
  await adapter.waitForDeployment();
  return adapter;
}

/** Use the selected test verifiers alongside compiled verifiers for the remaining pool routes. */
export async function deployShieldedPoolVerifierAdapter(hre, verifiers) {
  const configured = { ...verifiers };
  for (const [route, { verifierContractName }] of Object.entries(SHIELDED_DEPLOYMENT_CIRCUITS)) {
    configured[route] ??= await hre.ethers.deployContract(verifierContractName);
  }
  return deployUnifiedVerifierAdapter(hre, configured);
}
