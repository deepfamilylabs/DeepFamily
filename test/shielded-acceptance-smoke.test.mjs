import assert from "node:assert/strict";
import path from "node:path";

import hre from "hardhat";
import { executeChainTransaction } from "@deepfamily/chain-client";

import { deployIntegratedFixture } from "./fixtures/integrated.mjs";
import { addPersonVersion } from "../lib/seedHelpers.js";
import { runShieldedAcceptanceSmoke } from "../scripts/lib/shieldedAcceptanceSmoke.mjs";
import { runZkBuild } from "../scripts/zk-build.mjs";

const root = path.resolve(import.meta.dirname, "..");

describe("integrated shielded acceptance smoke", function () {
  this.timeout(600_000);

  before(async function () {
    // Candidate validation covers every shielded circuit, including receive presentations.
    // Rebuild ignored R1CS/WASM outputs while retaining the pinned public keys and verifiers.
    await runZkBuild({ root, circuit: "shielded" });
  });

  it("funds both budget paths with all five pool routes, the shared DEEP token and actual lineage", async function () {
    const connection = await hre.network.create();
    const deployed = await deployIntegratedFixture(connection);
    const [signer] = await connection.ethers.getSigners();
    const person = {
      fullName: "Acceptance Child",
      passphrase: "local full shielded acceptance proof",
      isBirthBC: false,
      birthYear: 1990,
      birthMonth: 1,
      birthDay: 1,
      gender: 255,
    };
    const father = {
      fullName: "Acceptance Father",
      passphrase: person.passphrase,
      isBirthBC: false,
      birthYear: 1960,
      birthMonth: 1,
      birthDay: 1,
      gender: 1,
    };
    const mother = {
      fullName: "Acceptance Mother",
      passphrase: person.passphrase,
      isBirthBC: false,
      birthYear: 1962,
      birthMonth: 1,
      birthDay: 1,
      gender: 2,
    };
    const proofArtifacts = {
      wasm: path.resolve("frontend/public/zk/identity/person_commitment.wasm"),
      zkey: path.resolve("frontend/public/zk/identity/person_commitment_final.zkey"),
    };
    const recordTx = async (label, send) => (await executeChainTransaction({ provider: connection.ethers.provider, send, label })).receipt;
    const recordReceipt = async (_label, receipt) => receipt;
    const personResult = await addPersonVersion({
      deepFamily: deployed.deepFamily,
      signer,
      personData: person,
      fatherData: father,
      motherData: mother,
      proofArtifacts,
    });
    const reward = await deployed.token.recentReward();
    await (await deployed.token.approve(await deployed.deepFamily.getAddress(), reward)).wait();
    await (await deployed.deepFamily.endorseVersion(personResult.personHash, 1, 0, reward)).wait();

    const result = await runShieldedAcceptanceSmoke({
      connection,
      deployed,
      signer,
      person,
      father,
      mother,
      personResult,
      recordTx,
      recordReceipt,
      proofArtifacts,
    });
    assert.equal(result.status, "passed");
    assert.equal(Object.keys(result.proofs).length, 8);
    assert.equal(result.proofs.fund.publicSignals[2], "0");
    for (const action of ["privateTransfer", "unshield"]) {
      assert.equal(result.proofs[action].publicSignals.length, 10);
      assert.equal(result.proofs[`${action}4`].publicSignals.length, 16);
      assert.equal(result.proofs[`${action}4`].execution, "verifier-call");
    }
    assert.equal(result.scenario.fundLabel, "shielded-action-fund");
    assert.equal(result.scenario.receiveCode.verified, true);
    assert.equal(result.proofs.claim.execution, "verifier-call");
    assert.equal(result.scenario.claimCount, 3);
    assert.equal(result.scenario.periodDays, "7");
    assert.equal(result.scenario.recoveredNotes, result.scenario.recoveryEventCount);
    assert.equal(result.scenario.totalShieldedAfter, "3400");
    assert.equal(result.scenario.poolTokenAfter, "3400");
    assert.equal(result.scenario.identityBudget.claimProof.execution, "verifier-call");
    assert.equal(result.scenario.identityBudget.fundingLabel, "shielded-action-fund-identity");
    assert.equal(result.scenario.identityBudget.fundProof.publicSignals[3], "1");
    assert.equal(result.scenario.identityBudget.periodDays, "7");
    assert.equal(result.scenario.identityBudget.fundProof.publicSignals[13], "7");
    const publicPeriodNullifiers = result.scenario.identityBudget.claimProof.publicSignals.slice(
      4,
      7,
    );
    const privatePeriodNullifiers = result.proofs.claim.publicSignals.slice(4, 7);
    assert.notDeepEqual(publicPeriodNullifiers, privatePeriodNullifiers);
    assert.equal(new Set(publicPeriodNullifiers).size, 3);
    assert.equal(new Set(privatePeriodNullifiers).size, 3);
  });
});
