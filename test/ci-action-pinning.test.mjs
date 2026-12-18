import { expect } from "chai";
import { checkPlan } from "../scripts/check.mjs";
import { SLITHER_PYTHON_VERSION } from "../scripts/lib/slitherEnvironment.mjs";
import { readFile } from "node:fs/promises";

const EXPECTED_ACTION_PINS = new Map([
  ["actions/checkout", "3d3c42e5aac5ba805825da76410c181273ba90b1"],
  ["actions/setup-node", "820762786026740c76f36085b0efc47a31fe5020"],
  ["actions/cache", "55cc8345863c7cc4c66a329aec7e433d2d1c52a9"],
  ["actions/setup-python", "6d4fd22b20465ccc0f7354476588e8df7c9ca0e0"],
  ["actions/upload-artifact", "cf430e030ddbb5b0abf93d22962f4752f3646cd9"],
]);

describe("CI action supply-chain policy", function () {
  it("pins every first-party action to the reviewed immutable commit", async function () {
    const workflow = (
      await Promise.all(
        ["ci.yml", "solidity-security.yml"].map((file) =>
          readFile(`.github/workflows/${file}`, "utf8"),
        ),
      )
    ).join("\n");
    const uses = [...workflow.matchAll(/^\s*uses:\s*([^@\s]+)@([^\s#]+)(?:\s+#\s+(.+))?$/gm)].map(
      ([, action, revision, annotation]) => ({ action, revision, annotation }),
    );

    expect(uses.length).to.be.greaterThan(0);
    for (const { action, revision, annotation } of uses) {
      expect(revision, action).to.equal(EXPECTED_ACTION_PINS.get(action));
      expect(annotation, action).to.match(/^v\d+\.\d+\.\d+$/);
    }
  });

  it("keeps setup-node's implicit package-manager cache disabled in every job", async function () {
    const workflow = (
      await Promise.all(
        ["ci.yml", "solidity-security.yml"].map((file) =>
          readFile(`.github/workflows/${file}`, "utf8"),
        ),
      )
    ).join("\n");
    const setupNodeSteps = workflow.split(/^\s*- name: Setup Node\.js\s*$/m).slice(1);

    expect(setupNodeSteps.length).to.be.greaterThan(0);
    for (const stepAndRemainder of setupNodeSteps) {
      const step = stepAndRemainder.split(/^\s*- name:/m, 1)[0];
      expect(step).to.include("package-manager-cache: false");
    }
  });

  it("runs circuit constraints independently of proving artifacts through the local check entry", async function () {
    const workflow = await readFile(".github/workflows/ci.yml", "utf8");
    const circuitJob = workflow
      .split(/^  circuit-constraints:\s*$/m)[1]
      ?.split(/^  [a-z][a-z0-9-]*:\s*$/m, 1)[0];
    expect(circuitJob, "Independent circuit constraints job").to.be.a("string");
    const commands = [...circuitJob.matchAll(/^\s*run:\s*(.+)$/gm)].map(([, command]) => command);
    expect(commands).to.deep.equal([
      "npm ci --no-audit --no-fund",
      "npm run zk:fetch",
      "npm run test:circuits",
    ]);
    expect(circuitJob).not.to.match(/^\s*(?:needs|if):/m);
    expect(circuitJob).not.to.match(/zk:(?:ptau|assets|development|production|artifacts)/);
    expect(workflow.match(/run: npm run test:circuits/g)).to.have.length(1);

    const manifest = JSON.parse(await readFile("package.json", "utf8"));
    expect(manifest.scripts["test:circuits"]).to.equal(
      "node --test circuits/test/shielded_*.test.mjs",
    );
    expect(manifest.scripts.check).to.equal("node scripts/check.mjs all");
    expect(checkPlan("all")).to.deep.include(["npm", "run", "test:circuits"]);
    expect(manifest.scripts.test).not.to.include("test:circuits");
  });

  it("uses the complete contract gate before frontend checks without repeating its steps", async function () {
    const workflow = await readFile(".github/workflows/ci.yml", "utf8");
    const buildJob = workflow
      .split(/^  build-test:\s*$/m)[1]
      ?.split(/^  [a-z][a-z0-9-]*:\s*$/m, 1)[0];
    const commands = [...buildJob.matchAll(/^\s*run:\s*(.+)$/gm)].map(([, command]) => command);
    expect(commands).to.include("npm run check:integration");
    const integration = checkPlan("integration").map((command) => command.join(" "));
    expect(integration.indexOf("npm run contracts:check")).to.be.lessThan(
      integration.indexOf("npm run frontend:build"),
    );
    expect(integration.filter((command) => command === "npm run contracts:check")).to.have.length(
      1,
    );
    expect(integration).to.include("npm run csp:scan --workspace deepfamily-frontend");
    expect(integration).to.include("npm run browser:check --workspace deepfamily-frontend");
    expect(integration).to.include("git diff --exit-code -- frontend/src/abi");
    expect(workflow).to.include("run: npm run check:fast");
    expect(buildJob).to.include("needs: fast-checks");
    expect(buildJob).to.include("if: always()");
    expect(buildJob).to.include("run: test '${{ needs.fast-checks.result }}' = 'success'");
    const nativeJob = workflow.split(/^  zk-native-platforms:\s*$/m)[1];
    for (const [job, command] of [
      [buildJob, "npm run check:integration"],
      [nativeJob, "npm test -- --no-compile"],
    ]) {
      const setup = "run: npm run contracts:security:setup -- --python python";
      expect(job).to.include(`python-version: "${SLITHER_PYTHON_VERSION}"`);
      expect(job).to.include(setup);
      expect(job.indexOf(setup)).to.be.lessThan(job.indexOf(`run: ${command}`));
    }
  });
});
