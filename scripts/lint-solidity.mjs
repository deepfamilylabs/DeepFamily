import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import solhint from "solhint";
import { validate } from "solhint/lib/config/config-validator.js";
import stylish from "solhint/lib/formatters/stylish.js";
import { generatedVerifierDigests } from "./lib/generatedVerifierDigests.mjs";

const config = JSON.parse(readFileSync(".solhint.json", "utf8"));
validate(config);
const root = fileURLToPath(new URL("../", import.meta.url));
const generated = generatedVerifierDigests(root, { includePresentations: true });
const exclusions = readFileSync(".solhintignore", "utf8").split(/\r?\n/).filter(Boolean);
if (
  config.excludedFiles?.length ||
  exclusions.length !== generated.size ||
  new Set(exclusions).size !== generated.size
)
  throw new Error("Only manifest-bound generated verifiers may be excluded from Solhint");
for (const file of exclusions) {
  if (
    !generated.has(file) ||
    createHash("sha256").update(readFileSync(file)).digest("hex") !== generated.get(file)
  )
    throw new Error(`Invalid generated verifier exclusion or stale source: ${file}`);
}
// A glob can miss hidden files, and Solhint's ignore matcher folds case.
// Only skip the exact catalog paths whose contents were checked above.
const reports = readdirSync("contracts", { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile() && entry.name.endsWith(".sol"))
  .map((entry) => path.join(entry.parentPath, entry.name).split(path.sep).join("/"))
  .filter((source) => !generated.has(source))
  .sort()
  .map((source) => solhint.processFile(source, config));
// The pinned Solhint CLI can exit successfully even when it reports errors.
console.log(stylish(reports));
if (reports.length === 0) throw new Error("Solhint did not analyze any Solidity files");
for (const report of reports) {
  const { disableAllByLine, disableRuleByLine } = report.commentDirectiveParser.ruleStore;
  if (disableAllByLine.some(Boolean) || disableRuleByLine.some((rules) => rules.size > 0))
    throw new Error(`Inline Solhint suppression is forbidden in ${report.file}`);
  if (report.errorCount || report.warningCount) process.exitCode = 1;
}
if (!process.exitCode)
  console.log(`[solhint] ${reports.length} files passed with zero errors and warnings`);
