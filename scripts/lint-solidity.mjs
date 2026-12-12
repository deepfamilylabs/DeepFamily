import { readFileSync } from "node:fs";
import solhint from "solhint";
import { validate } from "solhint/lib/config/config-validator.js";
import stylish from "solhint/lib/formatters/stylish.js";

const config = JSON.parse(readFileSync(".solhint.json", "utf8"));
validate(config);
config.excludedFiles = [
  ...(config.excludedFiles ?? []),
  ...readFileSync(".solhintignore", "utf8").split(/\r?\n/),
];

// Solhint 4.5.4's CLI exits successfully even when it reports errors.
const reports = solhint.processPath("contracts/**/*.sol", config);
console.log(stylish(reports));
if (reports.some((report) => report.errorCount > 0)) process.exitCode = 1;
