import test from "node:test";
import assert from "node:assert/strict";
import { canonicalizeFullName, isUnicodeWhiteSpaceOnly } from "../index.js";

test("fullName canonicalization trims only the frozen Unicode White_Space at the edges", () => {
  assert.equal(canonicalizeFullName(" \u3000Ａlice\u00a0\tSmith \n"), "Ａlice\u00a0\tSmith");
  assert.throws(() => canonicalizeFullName("\u2003\u3000"), /cannot be empty/);
});

test("Unicode White_Space classification uses the release-frozen table", () => {
  assert.equal(isUnicodeWhiteSpaceOnly("\u0085\u1680\u2028\u3000"), true);
  assert.equal(isUnicodeWhiteSpaceOnly("\t\n\u00a0\u2003\u202f\u205f"), true);
  assert.equal(isUnicodeWhiteSpaceOnly(""), false);
  assert.equal(isUnicodeWhiteSpaceOnly("\u200b"), false);
  assert.equal(isUnicodeWhiteSpaceOnly(" \u200b"), false);
});
