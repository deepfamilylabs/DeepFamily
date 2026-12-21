import { existsSync } from "node:fs";

const husky = await import("husky").catch((error) => {
  if (error?.code !== "ERR_MODULE_NOT_FOUND") throw error;
  console.log("[prepare] husky is not installed; skipping Git hook setup.");
});
husky?.default();

// A fresh clone has no hooks at its first checkout. CI has explicit fetch
// steps in the jobs that actually need proving files.
if (
  husky &&
  !process.env.CI &&
  process.env.DEEPFAMILY_CLOUD_DEV !== "1" &&
  process.env.HUSKY !== "0" &&
  existsSync(".git")
) {
  const { fetchAfterGitUpdate } = await import("./fetch-zk-assets.mjs");
  await fetchAfterGitUpdate({ install: true });
}
