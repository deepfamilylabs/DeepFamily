import { expect } from "chai";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkPlan } from "../scripts/check.mjs";

import {
  buildZkBuildCommands,
  parseArguments as parseBuildArguments,
  runZkBuild,
} from "../scripts/zk-build.mjs";
import {
  buildZkCheckCommands,
  parseArguments as parseCheckArguments,
  runZkCheck,
} from "../scripts/zk-check.mjs";
import { parseArguments as parseSetupArguments } from "../scripts/zk-setup.mjs";

const fixtureRoot = path.resolve("/fixture/deepfamily");

const captureError = async (operation) => {
  try {
    await operation();
    return null;
  } catch (error) {
    return error;
  }
};

const inspectFixtureCompiler = async ({ root, platform }) => ({
  path: path.join(root, "bin", platform === "win32" ? "circom.exe" : "circom"),
});

describe("public ZK command surface", function () {
  it("exposes the identity, disclosure and shielded top-level npm commands", function () {
    const packageJson = JSON.parse(
      fs.readFileSync(path.join(process.cwd(), "package.json"), "utf8"),
    );
    expect(Object.keys(packageJson.scripts).filter((name) => name.startsWith("zk:"))).to.deep.equal(
      [
        "zk:fetch",
        "zk:ptau:fetch",
        "zk:assets:compress",
        "zk:assets:fetch",
        "zk:assets:publish",
        "zk:build",
        "zk:setup:dev",
        "zk:setup",
        "zk:check",
      ],
    );
  });

  it("selects development keys through the shortcut and keeps the default setup formal", function () {
    const { scripts } = JSON.parse(fs.readFileSync("package.json", "utf8"));
    const options = (name) => parseSetupArguments(scripts[name].split(" ").slice(2));
    expect(options("zk:setup:dev")).to.include({ informal: true, rotate: false });
    expect(options("zk:setup")).to.include({ informal: false, rotate: false });
  });

  it("uses one local deploy command for every verifier and the pool", function () {
    const { scripts } = JSON.parse(
      fs.readFileSync(path.join(process.cwd(), "package.json"), "utf8"),
    );
    expect(scripts["dev:deploy"]).to.equal(
      "node scripts/ensure-zk-artifacts.mjs && hardhat --config hardhat.config.mjs run scripts/deploy-integrated.mjs --network localhost",
    );
    expect(scripts["dev:contract"]).to.equal(
      "npm run dev:deploy && npm run dev:fund && npm run dev:seed",
    );
  });

  it("keeps combined checks complete while reusing compiled artifacts", function () {
    const { scripts } = JSON.parse(fs.readFileSync("package.json", "utf8"));
    expect(scripts["contracts:check"]).to.include("npm run size");
    expect(scripts["contracts:check"]).to.include("npm run storage:check");
    expect(scripts["contracts:check"]).to.match(/^npm test -- --no-compile && /u);
    expect(scripts.test).to.match(/^npm run lint && /u);
    expect(checkPlan("lint")).to.deep.include(["npm", "run", "build", "--", "--force"]);
    expect(scripts.test).not.to.include("--no-compile");
    expect(scripts["dev:fund"]).to.include("run --no-compile scripts/fund-wallet.mjs");
    expect(scripts["frontend:check"]).to.equal("node scripts/check.mjs frontend");
    expect(
      checkPlan("frontend").filter((command) => command.includes("locales:check")),
    ).to.deep.equal([["npm", "run", "locales:check", "--workspace", "deepfamily-frontend"]]);
    expect(scripts).not.to.have.property("frontend:locales:check");
    expect(scripts).not.to.have.property("frontend:sync:abi");
    const frontend = JSON.parse(fs.readFileSync("frontend/package.json", "utf8")).scripts;
    expect(frontend.dev).to.match(/^npm run sync:abi && /u);
    expect(frontend.build).to.match(/^npm run sync:abi && /u);
  });
});

describe("parameterized ZK command wrappers", function () {
  describe("zk-setup argument parsing", function () {
    it("defaults to final setup without a mode option", function () {
      expect(parseSetupArguments([])).to.deep.equal({
        help: false,
        rotate: false,
        informal: false,
        ceremonyId: undefined,
        expectedCurrentManifestSha256: undefined,
        expectedSnarkjsRuntimeSha256: undefined,
      });
    });

    it("rejects development and production mode selectors", function () {
      for (const mode of ["development", "production"]) {
        for (const args of [["--mode", mode], [`--mode=${mode}`]]) {
          expect(() => parseSetupArguments(args)).to.throw("Usage: npm run zk:setup");
        }
      }
    });
  });

  for (const [label, parser] of [
    ["build", parseBuildArguments],
    ["check", parseCheckArguments],
  ]) {
    describe(`${label} argument parsing`, function () {
      it("defaults to all and accepts every supported circuit syntax", function () {
        expect(parser([])).to.deep.equal({ help: false, circuit: "all" });
        expect(parser(["--circuit", "all"])).to.deep.equal({
          help: false,
          circuit: "all",
        });
        expect(parser(["--circuit", "core"])).to.deep.equal({
          help: false,
          circuit: "core",
        });
        expect(parser(["--circuit", "person"])).to.deep.equal({
          help: false,
          circuit: "person",
        });
        expect(parser(["--circuit=disclosure"])).to.deep.equal({
          help: false,
          circuit: "disclosure",
        });
        expect(parser(["--circuit", "shielded"])).to.deep.equal({
          help: false,
          circuit: "shielded",
        });
        expect(parser(["--circuit=shielded:claim"])).to.deep.equal({
          help: false,
          circuit: "shielded:claim",
        });
        expect(parser(["-h"])).to.deep.equal({ help: true, circuit: "all" });
        expect(parser(["--help"])).to.deep.equal({ help: true, circuit: "all" });
      });

      it("rejects missing, unsupported, duplicate and unrelated arguments", function () {
        expect(() => parser(["--circuit"])).to.throw(/Usage/);
        expect(() => parser(["--circuit", "unknown"])).to.throw(
          /expected one of: all, core, person, disclosure/,
        );
        expect(() => parser(["--circuit="])).to.throw(
          /expected one of: all, core, person, disclosure/,
        );
        expect(() => parser(["--circuit", "legacy"])).to.throw(
          /expected one of: all, core, person, disclosure/,
        );
        expect(() => parser(["--circuit", "person", "--circuit", "disclosure"])).to.throw(/Usage/);
        expect(() => parser(["--unknown"])).to.throw(/Usage/);
        expect(() => parser("all")).to.throw(/argv must be an array/);
      });
    });
  }

  describe("zk-build", function () {
    it("builds the fixed person command without a shell", function () {
      expect(
        buildZkBuildCommands({
          root: fixtureRoot,
          circuit: "person",
          platform: "linux",
        }),
      ).to.deep.equal([
        {
          circuit: "person",
          executable: path.join(fixtureRoot, "bin", "circom"),
          args: [
            path.join("circuits", "identity", "person_commitment.circom"),
            "--r1cs",
            "--wasm",
            "--sym",
            "--O2",
            "--sanity_check",
            "2",
            "-l",
            "node_modules",
            "-l",
            path.join("node_modules", "circomlib", "circuits"),
            "-l",
            "circuits",
            "-o",
            path.join("zk-artifacts", "circuits"),
          ],
          cwd: fixtureRoot,
        },
      ]);
    });

    it("uses the Windows Circom executable name on win32", function () {
      const [command] = buildZkBuildCommands({
        root: fixtureRoot,
        circuit: "person",
        platform: "win32",
      });

      expect(command.executable).to.equal(path.join(fixtureRoot, "bin", "circom.exe"));
    });

    it("inspects the compiler, then creates the output directory and runs in order", async function () {
      const events = [];
      const commands = await runZkBuild({
        root: fixtureRoot,
        circuit: "all",
        platform: "linux",
        arch: "x64",
        compilerInspector: async ({ root, platform, arch }) => {
          events.push(["inspect", root, platform, arch]);
          return inspectFixtureCompiler({ root, platform });
        },
        directoryCreator: (directory) => events.push(["mkdir", directory]),
        runner: (command) => events.push(["run", command.circuit]),
      });

      expect(commands.map(({ circuit }) => circuit)).to.deep.equal([
        "person",
        "disclosure",
        "shielded:receiveCredential",
        "shielded:fundReceiveCredential",
        "shielded:identityCounterUpdate",
        "shielded:shield",
        "shielded:fund",
        "shielded:claim",
        "shielded:privateTransfer",
        "shielded:unshield",
        "shielded:receivePresentation",
        "shielded:fundReceivePresentation",
        "shielded:claim32",
        "shielded:privateTransfer4",
        "shielded:unshield4",
      ]);
      expect(events).to.deep.equal([
        ["inspect", fixtureRoot, "linux", "x64"],
        ["mkdir", path.join(fixtureRoot, "zk-artifacts", "circuits")],
        ["mkdir", path.join(fixtureRoot, "zk-artifacts", "shielded")],
        ["run", "person"],
        ["run", "disclosure"],
        ["run", "shielded:receiveCredential"],
        ["run", "shielded:fundReceiveCredential"],
        ["run", "shielded:identityCounterUpdate"],
        ["run", "shielded:shield"],
        ["run", "shielded:fund"],
        ["run", "shielded:claim"],
        ["run", "shielded:privateTransfer"],
        ["run", "shielded:unshield"],
        ["run", "shielded:receivePresentation"],
        ["run", "shielded:fundReceivePresentation"],
        ["run", "shielded:claim32"],
        ["run", "shielded:privateTransfer4"],
        ["run", "shielded:unshield4"],
      ]);
      expect(commands[1].args[0]).to.equal(
        path.join("circuits", "identity", "mint_disclosure.circom"),
      );
      expect(commands[2].args[0]).to.equal(
        path.join("circuits", "shielded", "shielded_receive_credential.circom"),
      );
      expect(commands[2].args.at(-1)).to.equal(path.join("zk-artifacts", "shielded"));
      expect(commands.at(-1).args[0]).to.equal(
        path.join("circuits", "shielded", "shielded_unshield_4.circom"),
      );
      expect(
        commands.every(({ executable }) => executable === path.join(fixtureRoot, "bin", "circom")),
      ).to.equal(true);
    });

    it("can compile one shielded action through the shared compiler path", async function () {
      const commands = await runZkBuild({
        root: fixtureRoot,
        circuit: "shielded:claim",
        platform: "linux",
        compilerInspector: inspectFixtureCompiler,
        directoryCreator: () => {},
        runner: () => {},
      });
      expect(commands).to.have.length(1);
      expect(commands[0].args[0]).to.equal(
        path.join("circuits", "shielded", "shielded_claim_64.circom"),
      );
      expect(commands[0].args.at(-1)).to.equal(path.join("zk-artifacts", "shielded"));
    });

    it("propagates a compiler execution error and does not run the next circuit", async function () {
      const failure = new Error("circom failed");
      const seen = [];
      const error = await captureError(() =>
        runZkBuild({
          root: fixtureRoot,
          platform: "linux",
          arch: "x64",
          compilerInspector: inspectFixtureCompiler,
          directoryCreator: () => {},
          runner: (command) => {
            seen.push(command.circuit);
            throw failure;
          },
        }),
      );

      expect(error).to.equal(failure);
      expect(seen).to.deep.equal(["person"]);
    });

    it("propagates an inspection error before creating directories or running commands", async function () {
      const failure = new Error("compiler provenance mismatch");
      const events = [];
      const error = await captureError(() =>
        runZkBuild({
          root: fixtureRoot,
          platform: "linux",
          arch: "x64",
          compilerInspector: async () => {
            throw failure;
          },
          directoryCreator: () => events.push("mkdir"),
          runner: () => events.push("run"),
        }),
      );

      expect(error).to.equal(failure);
      expect(events).to.deep.equal([]);
    });

    it("validates injected collaborators before making changes", async function () {
      const runnerError = await captureError(() => runZkBuild({ runner: null }));
      expect(runnerError?.message).to.match(/runner must be a function/);

      const directoryCreatorError = await captureError(() =>
        runZkBuild({ directoryCreator: null }),
      );
      expect(directoryCreatorError?.message).to.match(/directoryCreator must be a function/);

      const compilerInspectorError = await captureError(() =>
        runZkBuild({ compilerInspector: null }),
      );
      expect(compilerInspectorError?.message).to.match(/compilerInspector must be a function/);

      const overrideInspectorError = await captureError(() =>
        runZkBuild({ overrideInspector: null }),
      );
      expect(overrideInspectorError?.message).to.match(/overrideInspector must be a function/);
    });
  });

  describe("zk-check", function () {
    it("lets the release orchestrator run all other checks before its final ceremony", function () {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), "zk-check-separated-ceremony-"));
      try {
        fs.mkdirSync(path.join(root, "circuits"));
        fs.writeFileSync(path.join(root, "circuits", "shielded-production-manifest.json"), "{}");
        const seen = [];
        runZkCheck({ root, verifyCeremonies: false, runner: (command) => seen.push(command) });
        expect(seen.map(({ check }) => check).slice(0, 3)).to.deep.equal([
          "public-signal-layout",
          "build",
          "artifacts",
        ]);
        expect(seen.some(({ check }) => check.includes("ceremony"))).to.equal(false);
        expect(seen.filter(({ check }) => check === "proof")).to.have.length(2);
        expect(seen.at(-1).circuit).to.equal("receive");
        expect(() =>
          buildZkCheckCommands({ root, circuit: "core", verifyCeremonies: false }),
        ).to.throw("complete circuit bundle");
        expect(() => buildZkCheckCommands({ root, verifyCeremonies: "false" })).to.throw(
          "verifyCeremonies must be a boolean",
        );
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    });
    it("rebuilds and verifies artifacts and ceremony records before running proof checks", function () {
      const commands = buildZkCheckCommands({ root: fixtureRoot });
      expect(commands[0]).to.deep.equal({
        circuit: "shielded-layout",
        check: "public-signal-layout",
        executable: process.execPath,
        args: [path.join(fixtureRoot, "scripts", "generate-shielded-signal-layout.mjs"), "--check"],
        cwd: fixtureRoot,
      });
      expect(commands.slice(1, 4)).to.deep.equal(
        [
          ["build", "zk-build.mjs"],
          ["artifacts", "check-zk-artifacts.mjs"],
          ["ceremony", "zk-ceremony-verify.mjs"],
        ].map(([check, script]) => ({
          circuit: "all",
          check,
          executable: process.execPath,
          args: [path.join(fixtureRoot, "scripts", script)],
          cwd: fixtureRoot,
        })),
      );
      expect(commands[4].check).to.equal("proof");
      for (const circuit of ["core", "person", "disclosure", "shielded", "shielded:claim"]) {
        expect(
          buildZkCheckCommands({ root: fixtureRoot, circuit }).some(
            (command) => command.circuit === "all",
          ),
          `scoped ${circuit} check must not require the complete artifact bundle`,
        ).to.equal(false);
      }
    });

    it("builds fixed proof and constraint commands in person/disclosure order", function () {
      const commands = buildZkCheckCommands({ root: fixtureRoot, circuit: "core" });
      expect(commands).to.deep.equal([
        {
          circuit: "person",
          check: "proof",
          executable: process.execPath,
          args: [
            path.join(fixtureRoot, "tasks", "zk-person-hash-check.mjs"),
            "--prove",
            "--wasm",
            "./frontend/public/zk/identity/person_commitment.wasm",
            "--zkey",
            "./frontend/public/zk/identity/person_commitment_final.zkey",
            "--input",
            "./circuits/test/proof/person_commitment_input.json",
            "--submitter",
            "0x1234567890123456789012345678901234567890",
          ],
          cwd: fixtureRoot,
        },
        {
          circuit: "person",
          check: "constraints",
          executable: process.execPath,
          args: [
            path.join(fixtureRoot, "circuits", "test", "test_circuit_constraints.js"),
            "--circuit",
            "person",
          ],
          cwd: fixtureRoot,
        },
        {
          circuit: "person",
          check: "parents",
          executable: process.execPath,
          args: [path.join(fixtureRoot, "circuits", "test", "test_parent_existence.js")],
          cwd: fixtureRoot,
        },
        {
          circuit: "disclosure",
          check: "proof",
          executable: process.execPath,
          args: [
            path.join(fixtureRoot, "tasks", "zk-mint-disclosure-check.mjs"),
            "--prove",
            "--wasm",
            "./frontend/public/zk/identity/mint_disclosure.wasm",
            "--zkey",
            "./frontend/public/zk/identity/mint_disclosure_final.zkey",
            "--input",
            "./circuits/test/proof/mint_disclosure_input.json",
          ],
          cwd: fixtureRoot,
        },
        {
          circuit: "disclosure",
          check: "constraints",
          executable: process.execPath,
          args: [
            path.join(fixtureRoot, "circuits", "test", "test_circuit_constraints.js"),
            "--circuit",
            "disclosure",
          ],
          cwd: fixtureRoot,
        },
      ]);
    });

    it("checks configured shielded development artifacts and the available real proof fixtures by default", function () {
      const commands = buildZkCheckCommands({ root: fixtureRoot });
      expect(commands.map(({ circuit, check }) => [circuit, check]).at(-2)).to.deep.equal([
        "shielded",
        "development-artifacts-and-proof-smoke",
      ]);
      expect(commands.at(-2).args).to.deep.equal([
        path.join(fixtureRoot, "scripts", "zk-shielded-development-proof-smoke.mjs"),
      ]);
      expect(commands.at(-1)).to.deep.equal({
        circuit: "receive",
        check: "current-artifacts-and-proof-smoke",
        executable: process.execPath,
        args: [path.join(fixtureRoot, "scripts", "receive-proof-smoke.mjs"), "--current"],
        cwd: fixtureRoot,
      });
      expect(
        buildZkCheckCommands({ root: fixtureRoot, circuit: "shielded:unshield" }).at(-1).args,
      ).to.deep.equal([
        path.join(fixtureRoot, "scripts", "zk-shielded-development-proof-smoke.mjs"),
        "--artifact",
        "unshield",
      ]);
    });

    it("runs the existing Claim32 proof fixture in a focused development check", function () {
      const commands = buildZkCheckCommands({ root: fixtureRoot, circuit: "shielded:claim32" });
      expect(commands).to.have.length(2);
      expect(commands[0].check).to.equal("public-signal-layout");
      expect(commands[1].check).to.equal("development-proof-smoke");
      expect(commands[1].args).to.deep.equal([
        path.join(fixtureRoot, "scripts", "zk-shielded-development-proof-smoke.mjs"),
        "claim32",
      ]);
    });

    it("verifies the complete ceremony once and retains scoped shielded verification", function () {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), "zk-check-production-selection-"));
      try {
        fs.mkdirSync(path.join(root, "circuits"));
        fs.writeFileSync(path.join(root, "circuits", "shielded-production-manifest.json"), "{}");
        const commands = buildZkCheckCommands({ root });
        expect(commands.filter(({ check }) => check === "ceremony")).to.have.length(1);
        expect(commands.some(({ check }) => check === "production-ceremony")).to.equal(false);
        expect(commands.some(({ circuit }) => circuit === "shielded")).to.equal(false);
        const scoped = buildZkCheckCommands({ root, circuit: "shielded" });
        expect(scoped).to.have.length(2);
        expect(scoped[0].check).to.equal("public-signal-layout");
        expect(scoped[1].check).to.equal("production-ceremony");
        expect(scoped[1].args[0]).to.equal(
          path.join(root, "scripts", "zk-shielded-production-check.mjs"),
        );
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    });

    it("checks linked receive proofs last when validating the complete protocol", function () {
      const seen = [];
      runZkCheck({ root: fixtureRoot, runner: (command) => seen.push(command.circuit) });
      expect(seen.at(-1)).to.equal("receive");
      expect(seen.filter((name) => name === "receive")).to.have.length(1);
      for (const circuit of ["core", "person", "disclosure", "shielded", "shielded:claim"]) {
        expect(
          buildZkCheckCommands({ root: fixtureRoot, circuit }).every(
            (command) => command.circuit !== "receive",
          ),
        ).to.equal(true);
      }
    });

    it("runs only the selected circuit", function () {
      const seen = [];
      const commands = runZkCheck({
        root: fixtureRoot,
        circuit: "disclosure",
        runner: (command) => seen.push(`${command.circuit}:${command.check}`),
      });
      expect(commands.map(({ circuit, check }) => `${circuit}:${check}`)).to.deep.equal([
        "disclosure:proof",
        "disclosure:constraints",
      ]);
      expect(seen).to.deep.equal(["disclosure:proof", "disclosure:constraints"]);
    });

    it("propagates a proof-check error and does not run the next circuit", function () {
      const failure = new Error("proof verification failed");
      const seen = [];
      expect(() =>
        runZkCheck({
          root: fixtureRoot,
          circuit: "core",
          runner: (command) => {
            seen.push(`${command.circuit}:${command.check}`);
            throw failure;
          },
        }),
      ).to.throw(failure);
      expect(seen).to.deep.equal(["person:proof"]);
    });

    for (const [index, failedCheck] of [
      "public-signal-layout",
      "build",
      "artifacts",
      "ceremony",
    ].entries()) {
      it(`stops before proofs when the ${failedCheck} check fails`, function () {
        const failure = new Error(`${failedCheck} failed`);
        const seen = [];
        expect(() =>
          runZkCheck({
            root: fixtureRoot,
            runner: ({ check }) => {
              seen.push(check);
              if (check === failedCheck) throw failure;
            },
          }),
        ).to.throw(failure);
        expect(seen).to.deep.equal(
          ["public-signal-layout", "build", "artifacts", "ceremony"].slice(0, index + 1),
        );
      });
    }

    it("rejects an invalid runner and programmatic circuit selection", function () {
      expect(() => runZkCheck({ runner: null })).to.throw(/runner must be a function/);
      expect(() => buildZkCheckCommands({ circuit: "invalid" })).to.throw(
        /expected one of: all, core, person, disclosure/,
      );
    });
  });
});
