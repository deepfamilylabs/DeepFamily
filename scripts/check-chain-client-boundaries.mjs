import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = fileURLToPath(new URL("../", import.meta.url));
const roots = ["frontend/src", "frontend/scripts", "lib", "tasks", "scripts", "hardhat"];
// Runtime lists use bounded selectors even for a one-row page. Receipt checks on
// the Archive itself are separate from the Reader's browsing API.
const replacedFamilyReads = new Set([
  "personVersionsPage", "childrenPage", "trustedEndorsersPage", "versionBatch", "parentLinkRecords",
  "packedStatsPage", "packedEndorsementsPage", "versionTokensPage", "versionTokenRecordsPage",
  "versionEndorsementCount", "ownedTokensPage", "nftProfiles",
  "hasEndorser", "tokenOfOwnerByIndex", "personVersionAt", "versionTokenAt", "childrenOf",
  "trustedEndorserAt", "getNFTProfile", "getStoryState", "getStoryRecordRef", "storySummaries",
]);

function familyReadName(call) {
  const fn = call.expression;
  if (ts.isElementAccessExpression(fn) && ts.isStringLiteralLike(fn.argumentExpression))
    return fn.argumentExpression.text;
  const name = ts.isPropertyAccessExpression(fn) ? fn.name.text : ts.isIdentifier(fn) ? fn.text : "";
  if (name !== "call" && name !== "callContract") return name;
  const method = call.arguments[name === "call" ? 0 : 1];
  return method && ts.isStringLiteralLike(method) ? method.text : "";
}

const waitMethods = new Set(["wait", "waitForTransaction", "waitForDeployment"]);

async function sourceFiles(directory) {
  const entries = await fs.readdir(directory, { withFileTypes: true });
  const files = await Promise.all(entries.map(async (entry) => {
    if (["node_modules", "test-helpers", "__tests__"].includes(entry.name)) return [];
    const filename = path.join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(filename);
    return /\.(?:m?js|tsx?)$/.test(entry.name) && !/\.(?:test|spec|d)\./.test(entry.name)
      ? [filename] : [];
  }));
  return files.flat();
}

const violations = [];
for (const directory of roots) {
  for (const filename of await sourceFiles(path.join(root, directory))) {
    const source = await fs.readFile(filename, "utf8");
    const parsed = ts.createSourceFile(filename, source, ts.ScriptTarget.Latest, true);
    const report = (node, message) => {
      const line = parsed.getLineAndCharacterOfPosition(node.getStart(parsed)).line + 1;
      violations.push(`${path.relative(root, filename)}:${line}: ${message}`);
    };
    const visit = (node) => {
      if (directory.startsWith("frontend/") && ts.isCallExpression(node)) {
        const method = familyReadName(node);
        if (replacedFamilyReads.has(method)) report(node, `use a batch read in place of ${method}`);
      }
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
          waitMethods.has(node.expression.name.text)) {
        report(node, "use chain-client execution or receipt tracking");
      }
      if (ts.isNewExpression(node) &&
          (ts.isIdentifier(node.expression) && node.expression.text === "Contract" ||
           ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "Contract")) {
        report(node, "construct contracts with createChainContract");
      }
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
          node.expression.name.text === "getContractAt") {
        let parent = node.parent;
        while (ts.isAwaitExpression(parent) || ts.isParenthesizedExpression(parent)) parent = parent.parent;
        if (!ts.isCallExpression(parent) || !ts.isIdentifier(parent.expression) ||
            parent.expression.text !== "instrumentChainContract") {
          report(node, "instrument Hardhat contract instances with instrumentChainContract");
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(parsed);
  }
}
if (violations.length) {
  console.error(violations.join("\n"));
  process.exitCode = 1;
} else {
  console.log("Runtime contract clients and transaction waits use @deepfamily/chain-client.");
}
