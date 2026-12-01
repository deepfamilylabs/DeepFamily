import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { circomIncludeDirectories } from "./circomToolchain.mjs";

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** Bind each entry point and the exact files it includes, with paths relative to the checkout. */
export function circomSourceClosureSha256(root, sources) {
  root = fs.realpathSync.native(root);
  const libraries = circomIncludeDirectories(root);
  const pending = sources.map((source) => path.resolve(root, source));
  const files = new Map();
  while (pending.length > 0) {
    const requested = pending.pop();
    const file = fs.realpathSync.native(requested);
    const relative = path.relative(root, file).split(path.sep).join("/");
    if (
      relative === ".." ||
      relative.startsWith("../") ||
      path.isAbsolute(relative) ||
      file !== path.resolve(requested) ||
      !fs.lstatSync(requested).isFile()
    ) {
      throw new Error(`Circom sources must be ordinary files inside the checkout: ${requested}`);
    }
    if (files.has(relative)) continue;
    const contents = fs.readFileSync(file);
    files.set(relative, sha256(contents));
    const uncommented = contents
      .toString("utf8")
      .replace(/"[^"\n]*"|\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/gu, (token) =>
        token.startsWith('"') ? token : " ",
      );
    for (const [, name] of uncommented.matchAll(/\binclude\s*"([^"\n]*)"\s*;|"[^"\n]*"/gu)) {
      if (name === undefined) continue;
      // Circom searches beside the including file before trying each -l root in order.
      // Let the filesystem resolve any parent segments in the include.
      const candidates = path.isAbsolute(name)
        ? [name]
        : [path.dirname(file), ...libraries].map((directory) => directory + path.sep + name);
      const include = candidates.find((candidate) =>
        fs.statSync(candidate, { throwIfNoEntry: false })?.isFile(),
      );
      if (include === undefined) {
        throw new Error(`Circom include is unavailable: ${name} (from ${relative})`);
      }
      pending.push(include);
    }
  }
  return sha256(JSON.stringify([...files].sort()));
}

export function assertCircomIncludeClosure(root, source, expected, label) {
  if (!/^[0-9a-f]{64}$/u.test(expected ?? "")) {
    throw new Error(`${label} includeClosureSha256 must be a SHA-256 digest`);
  }
  if (circomSourceClosureSha256(root, [source]) !== expected) {
    throw new Error(`${label} includeClosureSha256 does not match the current Circom sources`);
  }
}
