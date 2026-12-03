import fs from "node:fs";
import path from "node:path";

/** The Solidity security workflow pins the same interpreter for its analyzer job. */
export const SLITHER_PYTHON_VERSION = "3.14.4";
export const SLITHER_VENV_DIRECTORY = ".venv-slither";

export function slitherVenvPython(root, platform = process.platform) {
  return platform === "win32"
    ? path.join(root, SLITHER_VENV_DIRECTORY, "Scripts", "python.exe")
    : path.join(root, SLITHER_VENV_DIRECTORY, "bin", "python");
}

/** An explicit interpreter wins, then the project analyzer environment, then `python3`. */
export function resolveSlitherPython({
  root,
  env = process.env,
  platform = process.platform,
  exists = fs.existsSync,
}) {
  if (env.SOLIDITY_SECURITY_PYTHON) return env.SOLIDITY_SECURITY_PYTHON;
  const local = slitherVenvPython(root, platform);
  return exists(local) ? local : "python3";
}
