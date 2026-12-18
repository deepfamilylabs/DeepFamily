import { expect } from "chai";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import {
  validateMintDisclosureInput,
  computeExpectedSignals,
  comparePublicSignals,
  parseArgs,
  loadPublicSignals,
  loadJson,
} from "../tasks/zk-mint-disclosure-check.mjs";
import mintDisclosureProof from "../lib/mintDisclosureProof.js";
import { SNARK_SCALAR_FIELD } from "@deepfamily/protocol-core";

const { buildMintDisclosureInput } = mintDisclosureProof;
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

describe("zk-mint-disclosure-check helpers", function () {
  describe("validateMintDisclosureInput", function () {
    it("normalizes current mint-disclosure input shape", function () {
      const raw = {
        nameField: "123",
        derivedSecretField: 9,
        disclosureMask: "5",
        birthCutoff: "20080101",
        mintContext: 42,
        packedBirthGenderField: "456",
        minterAddress: "4660",
        selfSuiteId: 2,
      };
      const validated = validateMintDisclosureInput(raw);
      expect(validated.nameField).to.equal(123n);
      expect(validated.derivedSecretField).to.equal(9n);
      expect(validated.disclosureMask).to.equal(5n);
      expect(validated.birthCutoff).to.equal(20080101n);
      expect(validated.mintContext).to.equal(42n);
      expect(validated.packedBirthGenderField).to.equal(456n);
      expect(validated.minterAddress).to.equal(4660n);
    });

    it("rejects malformed objects", function () {
      expect(() => validateMintDisclosureInput(null)).to.throw(/Input JSON/);
      expect(() => validateMintDisclosureInput({})).to.throw(/nameField/);
    });

    it("rejects truncated field elements and out-of-range private field encodings", function () {
      const raw = loadJson(
        path.join(__dirname, "../circuits/test/proof/mint_disclosure_input.json"),
      );
      for (const patch of [
        { nameField: Number.MAX_SAFE_INTEGER + 1 },
        { derivedSecretField: SNARK_SCALAR_FIELD.toString() },
        { nameField: SNARK_SCALAR_FIELD.toString() },
        { packedBirthGenderField: 1n << 41n },
        { packedBirthGenderField: 13n << 17n },
        { packedBirthGenderField: 32n << 9n },
      ]) {
        expect(() => validateMintDisclosureInput({ ...raw, ...patch })).to.throw(
          Object.keys(patch)[0],
        );
      }
    });
  });

  describe("computeExpectedSignals", function () {
    it("matches the active mint-disclosure helper semantics", async function () {
      const built = buildMintDisclosureInput(
        {
          fullName: "  Alice　Smith  ",
          derivedSecretField: 9n,
          isBirthBC: false,
          birthYear: 1990,
          birthMonth: 5,
          birthDay: 15,
          gender: 1,
        },
        "0x1234567890123456789012345678901234567890",
        { selfSuiteId: 2, disclosureMask: 5, birthCutoff: 20080101, mintContext: 42n },
      );

      const expected = await computeExpectedSignals(validateMintDisclosureInput(built.input));
      expect(expected).to.deep.equal([
        built.person.identityCommitment.toString(),
        ...Object.values(built.disclosureFields).map(String),
        built.input.minterAddress,
        built.suiteCommitment.toString(),
      ]);
    });
  });

  describe("comparePublicSignals", function () {
    it("detects mismatches", function () {
      const { match, mismatches } = comparePublicSignals(["1", "2"], ["1", "3"]);
      expect(match).to.equal(false);
      expect(mismatches).to.deep.equal([{ index: 1, expected: "2", actual: "3" }]);
    });
  });

  describe("parseArgs", function () {
    it("parses supported CLI flags", function () {
      const parsed = parseArgs([
        "--input",
        "input.json",
        "--public",
        "public.json",
        "--wasm",
        "a.wasm",
        "--zkey",
        "b.zkey",
        "--prove",
      ]);

      expect(parsed).to.deep.equal({
        prove: true,
        help: false,
        input: "input.json",
        public: "public.json",
        wasm: "a.wasm",
        zkey: "b.zkey",
      });
    });

    it("throws on unknown flags", function () {
      expect(() => parseArgs(["--unknown"])).to.throw(/Unknown argument/);
    });
  });

  describe("loadPublicSignals", function () {
    it("supports plain arrays and object wrappers", function () {
      const arrayPath = path.join(__dirname, "../tmp_public_array.json");
      const objectPath = path.join(__dirname, "../tmp_public_object.json");

      fs.writeFileSync(arrayPath, JSON.stringify(["1", "2"]));
      fs.writeFileSync(objectPath, JSON.stringify({ publicSignals: [1, 2] }));

      try {
        expect(loadPublicSignals(arrayPath)).to.deep.equal(["1", "2"]);
        expect(loadPublicSignals(objectPath)).to.deep.equal(["1", "2"]);
      } finally {
        fs.unlinkSync(arrayPath);
        fs.unlinkSync(objectPath);
      }
    });
  });

  describe("loadJson", function () {
    it("loads JSON relative to cwd", function () {
      const filePath = path.join(__dirname, "../tmp_disclosure_input.json");
      fs.writeFileSync(filePath, JSON.stringify({ ok: true }));

      try {
        expect(loadJson(filePath)).to.deep.equal({ ok: true });
      } finally {
        fs.unlinkSync(filePath);
      }
    });
  });
});
