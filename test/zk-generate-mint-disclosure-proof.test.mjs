import { expect } from "chai";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import mintDisclosureProof from "../lib/mintDisclosureProof.js";
import {
  buildMintDisclosureTaskInput,
  normalizeNameForHash,
  parseMintDisclosurePersonArgs,
  resolveExistingFile,
} from "../tasks/zk-generate-mint-disclosure-proof.mjs";

const { buildMintDisclosureInput } = mintDisclosureProof;

describe("zk-generate-mint-disclosure-proof helpers", function () {
  describe("normalizeNameForHash", function () {
    it("trims boundary whitespace and preserves the name's internal characters", function () {
      expect(normalizeNameForHash("\u0085  Ａlice　 Cafe\u0301  \u00a0")).to.equal(
        "Ａlice　 Cafe\u0301",
      );
    });

    it("does not treat BOM as Unicode White_Space", function () {
      expect(normalizeNameForHash("Alice\ufeffSmith")).to.equal("Alice\ufeffSmith");
    });
  });

  describe("parseMintDisclosurePersonArgs", function () {
    it("parses current mint-disclosure person fields", function () {
      const person = parseMintDisclosurePersonArgs({
        fullname: "Alice Smith",
        derivedsecretfield: "7",
        birthbc: "false",
        birthyear: "1990",
        birthmonth: "5",
        birthday: "15",
        gender: "1",
      });

      expect(person).to.deep.equal({
        fullName: "Alice Smith",
        derivedSecretField: 7n,
        isBirthBC: false,
        birthYear: 1990,
        birthMonth: 5,
        birthDay: 15,
        gender: 1,
      });
    });

    it("rejects invalid numeric ranges", function () {
      expect(() =>
        parseMintDisclosurePersonArgs({
          fullname: "Alice Smith",
          birthyear: "70000",
          birthmonth: "5",
          birthday: "15",
          gender: "1",
        }),
      ).to.throw(/birthYear/);
    });

    it("accepts the full uint8 gender range and rejects values above it", function () {
      const args = {
        fullname: "Custom Gender",
        birthyear: "1990",
        birthmonth: "5",
        birthday: "15",
      };

      expect(parseMintDisclosurePersonArgs({ ...args, gender: "255" }).gender).to.equal(255);
      expect(() => parseMintDisclosurePersonArgs({ ...args, gender: "256" })).to.throw(
        /gender must be an integer in \[0, 255\]/,
      );
    });
  });

  describe("buildMintDisclosureTaskInput", function () {
    it("matches the active mint-disclosure helper output", function () {
      const args = {
        fullname: "  Alice　Smith  ",
        derivedsecretfield: "9",
        disclosuremask: "5",
        birthcutoff: "20080101",
        mintcontext: "42",
        birthbc: "false",
        birthyear: "1990",
        birthmonth: "5",
        birthday: "15",
        gender: "1",
        selfsuiteid: "2",
        minter: "0x1234567890123456789012345678901234567890",
      };

      const taskBuilt = buildMintDisclosureTaskInput(args);
      const expected = buildMintDisclosureInput(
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

      expect(taskBuilt.built.input).to.deep.equal(expected.input);
      expect(taskBuilt.built.canonicalFullName).to.equal("Alice　Smith");
      expect(taskBuilt.built.disclosureFields).to.deep.equal(expected.disclosureFields);
    });
  });

  describe("resolveExistingFile", function () {
    const tempDirs = [];

    afterEach(function () {
      while (tempDirs.length > 0) {
        const dir = tempDirs.pop();
        fs.rmSync(dir, { recursive: true, force: true });
      }
    });

    it("prefers explicit paths", function () {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "disclosure-explicit-"));
      tempDirs.push(dir);
      const filePath = path.join(dir, "target.txt");
      fs.writeFileSync(filePath, "hello");

      const resolved = resolveExistingFile("target", filePath, []);
      expect(resolved).to.equal(filePath);
    });

    it("falls back to candidate list", function () {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "disclosure-candidate-"));
      tempDirs.push(dir);
      const filePath = path.join(dir, "candidate.txt");
      fs.writeFileSync(filePath, "hello");

      const resolved = resolveExistingFile("target", "", [filePath]);
      expect(resolved).to.equal(filePath);
    });

    it("throws when nothing is found", function () {
      expect(() => resolveExistingFile("missing", "", [])).to.throw(/Unable to locate missing/);
    });
  });
});
