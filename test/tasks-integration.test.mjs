import { expect } from "chai";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import hre from "hardhat";
import { ensureIntegratedSystem } from "../hardhat/integratedDeployment.mjs";
import seedHelpers from "../lib/seedHelpers.js";
import "../hardhat-test-setup.mjs";

const { computePersonHash } = seedHelpers;

describe("Hardhat Tasks Integration", function () {
  this.timeout(240_000);

  let connection;
  let deepFamily;
  let deepFamilyReader;
  let signer;
  let signerAddress;
  let originalCreate;
  let personHash;

  const personArgs = {
    fullname: "Task Runner Example",
    passphrase: "task runner unified passphrase",
    birthbc: "false",
    birthyear: "1990",
    birthmonth: "5",
    birthday: "15",
    gender: "255",
    fathername: "",
    mothername: "",
    fatherversion: "0",
    motherversion: "0",
  };

  before(async function () {
    connection = await hre.network.create();
    originalCreate = hre.network.create.bind(hre.network);
    hre.network.create = async () => connection;

    ({ deepFamily, deepFamilyReader } = await ensureIntegratedSystem(connection));
    [signer] = await connection.ethers.getSigners();
    signerAddress = await signer.getAddress();
    personHash = await computePersonHash({
      personData: {
        fullName: personArgs.fullname,
        passphrase: personArgs.passphrase,
        isBirthBC: false,
        birthYear: 1990,
        birthMonth: 5,
        birthDay: 15,
        gender: 255,
      },
    });
  });

  after(async function () {
    hre.network.create = originalCreate;
    await connection?.close?.();
  });

  it("runs networks tasks without error", async function () {
    const networks = await hre.tasks.getTask("networks:list").run({});
    expect(networks.some((network) => network.name === "localhost")).to.equal(true);

    const originalBrokenRpc = hre.config.networks.__broken_rpc_test;
    hre.config.networks.__broken_rpc_test = {
      type: "http",
      chainId: 31337,
    };

    try {
      const summary = await hre.tasks.getTask("networks:check").run({
        delay: "0",
        only: "__broken_rpc_test",
        exclude: "",
        includeMissing: false,
      });

      expect(summary.totalChecked).to.equal(1);
      expect(summary.success).to.equal(0);
      expect(summary.failed).to.equal(1);
      expect(summary.results.__broken_rpc_test).to.equal(false);
    } finally {
      if (originalBrokenRpc === undefined) {
        delete hre.config.networks.__broken_rpc_test;
      } else {
        hre.config.networks.__broken_rpc_test = originalBrokenRpc;
      }
    }
  });

  it("runs add-person, endorse, mint, and story tasks end-to-end", async function () {
    await hre.tasks.getTask("add-person").run(personArgs);

    const [, totalVersions] = await deepFamilyReader.listPersonVersions(personHash, 0, 10);
    expect(Number(totalVersions)).to.equal(1);

    await hre.tasks.getTask("endorse").run({
      person: personHash,
      vindex: "1",
      autoapprove: "true",
      approvebuffer: "1",
    });

    expect(Number((await deepFamily.endorsementOf(personHash, signerAddress)).versionIndex)).to.equal(1);

    await hre.tasks.getTask("mint-nft").run({
      person: personHash,
      vindex: "1",
      mask: "5",
      nickname: "Test nickname",
      avatar: "test/fixtures/avatar-256.jpg",
      fullname: "Task Runner Example",
      passphrase: personArgs.passphrase,
      birthyear: "1990",
      birthbc: "false",
      birthmonth: "5",
      birthday: "15",
      gender: "255",
      birthplace: "Shanghai",
      deathbc: "false",
      deathyear: "0",
      deathmonth: "0",
      deathday: "0",
      deathplace: "",
      storytitle: "Task biography 😀",
      story: "Task integration flow",
    });

    const tokenId = (await deepFamily.versionTokenSummary(personHash, 1)).latestTokenId;
    expect(tokenId).to.equal(1n);
    expect(await deepFamily.ownerOf(tokenId)).to.equal(signerAddress);
    const mintedProfile = await deepFamilyReader.getNFTProfile(tokenId);
    expect(mintedProfile.nickname).to.equal("Test nickname");
    expect(mintedProfile.avatar.payloadLength).to.be.gt(0n);
    expect(mintedProfile.identity.fullName).to.equal("Task Runner Example");
    expect(mintedProfile.identity.birthYear).to.equal(1990n);
    expect(mintedProfile.identity.birthMonth).to.equal(0n);
    expect(mintedProfile.identity.gender).to.equal(0n);
    expect(mintedProfile.supplement.birthPlace).to.equal("");

    await hre.tasks.getTask("add-story-record").run({
      tokenid: tokenId.toString(),
      recordindex: "1",
      title: "First journey",
      content: "Task-generated story record",
      type: "1",
      attachment: "",
      exphash: "",
    });

    const taskResult = await hre.tasks.getTask("list-story-records").run({
      tokenid: tokenId.toString(),
      offset: "0",
      limit: "10",
    });

    const [records, totalRecords, hasMore, nextOffset] = taskResult;

    expect(Number(totalRecords)).to.equal(2);
    expect(hasMore).to.equal(false);
    expect(Number(nextOffset)).to.equal(2);
    expect(records).to.have.lengthOf(2);
    expect(records[0].decoded.title).to.equal("Task biography 😀");
    expect(records[0].decoded.content).to.equal("Task integration flow");
    expect(records[0].decoded.recordType).to.equal(0);
    expect(records[1].decoded.title).to.equal("First journey");
    expect(records[1].decoded.content).to.equal("Task-generated story record");

    await hre.tasks.getTask("seal-story").run({
      tokenid: tokenId.toString(),
    });

    const metadata = await deepFamilyReader.getStoryState(tokenId);
    expect(metadata.isSealed).to.equal(true);
  });

  it("passes the resolved Archive to mint through hre.run", async function () {
    const originalMint = seedHelpers.mintPersonVersionNFT;
    const minted = { transactionHash: "0xadapter-mint" };
    let submitted;
    seedHelpers.mintPersonVersionNFT = async (input) => {
      submitted = input;
      return minted;
    };

    try {
      const result = await hre.run("mint-nft", {
        ...personArgs,
        person: personHash,
        vindex: "1",
        mask: "5",
        birthplace: "",
      });

      expect(result).to.equal(minted);
      expect(submitted.archive).to.exist;
      expect(await submitted.archive.getAddress()).to.equal(await submitted.deepFamily.archive());
      expect(await submitted.signer.getAddress()).to.equal(signerAddress);
      expect(submitted.personHash).to.equal(personHash);
      expect(submitted.versionIndex).to.equal(1);
    } finally {
      seedHelpers.mintPersonVersionNFT = originalMint;
    }
  });

  it("runs generate-mint-disclosure-proof in skip mode", async function () {
    const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), "deepfamily-disclosure-task-"));

    try {
      const result = await hre.tasks.getTask("generate-mint-disclosure-proof").run({
        fullname: "  Task   User  ",
        derivedsecretfield: "9",
        disclosuremask: "5",
        birthcutoff: "20080101",
        mintcontext: "42",
        birthbc: "false",
        birthyear: "1990",
        birthmonth: "5",
        birthday: "15",
        gender: "1",
        selfsuiteid: "1",
        output: outputDir,
        wasm: "",
        zkey: "",
        minter: "",
        skipProof: true,
      });

      const inputPath = path.join(outputDir, "mint_disclosure_input.json");
      expect(fs.existsSync(inputPath)).to.equal(false);
      expect(result).to.have.all.keys(
        "packedDisclosureParams", "disclosedNameField", "packedDisclosedBirthGender",
        "mintContextField", "minter",
      );
    } finally {
      fs.rmSync(outputDir, { recursive: true, force: true });
    }
  });
});
