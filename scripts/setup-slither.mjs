#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SLITHER_VERSION } from "./check-solidity-security.mjs";
import {
  SLITHER_PYTHON_VERSION,
  SLITHER_VENV_DIRECTORY,
  slitherVenvPython,
} from "./lib/slitherEnvironment.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const REQUIREMENTS = path.join("security", "slither-requirements.txt");
const USAGE = "Usage: npm run contracts:security:setup [-- --python <Python 3.14.4 executable>]";

export function parseArguments(argv) {
  if (argv.length === 0) return { python: "python3" };
  if (argv.length === 2 && argv[0] === "--python" && argv[1]) return { python: argv[1] };
  throw new Error(USAGE);
}

function run(executable, args, { capture = false } = {}) {
  const result = spawnSync(executable, args, {
    cwd: ROOT,
    encoding: "utf8",
    stdio: capture ? ["ignore", "pipe", "inherit"] : "inherit",
  });
  if (result.error || result.status !== 0) {
    throw new Error(
      `${executable} ${args.join(" ")} failed` + (result.error ? `: ${result.error.message}` : ""),
    );
  }
  return capture ? result.stdout.trim() : "";
}

const pythonVersion = (python) =>
  run(python, ["-c", "import platform; print(platform.python_version())"], { capture: true });

/** Creates or refreshes the gitignored analyzer environment that `contracts:security` uses. */
export function setupSlither({ python }) {
  const venvPython = slitherVenvPython(ROOT);
  if (fs.existsSync(venvPython)) {
    const existing = pythonVersion(venvPython);
    if (existing !== SLITHER_PYTHON_VERSION) {
      throw new Error(
        `${SLITHER_VENV_DIRECTORY} uses Python ${existing}, not ${SLITHER_PYTHON_VERSION}; ` +
          `remove it and run the setup again`,
      );
    }
  } else {
    const base = pythonVersion(python);
    if (base !== SLITHER_PYTHON_VERSION) {
      throw new Error(
        `Slither analysis uses Python ${SLITHER_PYTHON_VERSION}, as in CI; ${python} is ${base}. ` +
          USAGE,
      );
    }
    run(python, ["-m", "venv", SLITHER_VENV_DIRECTORY]);
  }
  run(venvPython, ["-m", "pip", "install", "--disable-pip-version-check", "-r", REQUIREMENTS]);
  const installed = run(
    venvPython,
    ["-c", "from importlib.metadata import version; print(version('slither-analyzer'))"],
    { capture: true },
  );
  if (installed !== SLITHER_VERSION) {
    throw new Error(`Installed slither-analyzer ${installed}, expected ${SLITHER_VERSION}`);
  }
  console.log(
    `[solidity-security] Slither ${installed} ready in ${SLITHER_VENV_DIRECTORY}; ` +
      "run npm run contracts:security",
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    setupSlither(parseArguments(process.argv.slice(2)));
  } catch (error) {
    console.error(`[solidity-security] ${error.message}`);
    process.exitCode = 1;
  }
}
