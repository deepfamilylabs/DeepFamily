import "../hardhat-test-setup.mjs";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect } from "chai";
import hre from "hardhat";
import { normalizeMintAvatar, readMintAvatarFile } from "../lib/mintAvatar.js";
import seedHelpers from "../lib/seedHelpers.js";
import { deployIntegratedFixture } from "./fixtures/integrated.mjs";
import { setupStubVerifiers } from "./helpers/testHelper.mjs";

const { ethers } = hre;
const {
  addPersonVersion,
  endorseVersion,
  mintPersonVersionNFT,
  computePersonHash,
  checkPersonExists,
  getPersonProgress,
  normalizeNameForHash,
  normalizePassphraseForHash,
} = seedHelpers;

const TEST_PASSPHRASE = "seed helper unified passphrase";

describe("SeedHelpers Library Tests", function () {
  this.timeout(240_000);

  async function setupSeedFixture() {
    const {
      deepFamily: deployedDeepFamily,
      deepFamilyReader,
      archive,
      token: deployedToken,
    } = await hre.networkHelpers.loadFixture(deployIntegratedFixture);

    const [signer] = await ethers.getSigners();
    const signerAddr = await signer.getAddress();

    const deepFamily = deployedDeepFamily.connect(signer);
    const token = deployedToken.connect(signer);

    await setupStubVerifiers(hre.ethers, deployedDeepFamily);

    return { deepFamily, reader: deepFamilyReader, archive, token, signer, signerAddr };
  }

  describe("computePersonHash", function () {
    it("uses the same trim-only rules for seed names and passphrases", function () {
      const original = "Ａlice　 Cafe\u0301  张·王\tSmith";
      const withBoundaryWhitespace = `\u0085\t　${original}\u00a0\n`;

      expect(normalizeNameForHash(withBoundaryWhitespace)).to.equal(original);
      expect(normalizePassphraseForHash(withBoundaryWhitespace)).to.equal(original);
      expect(normalizePassphraseForHash("\u0085　\t\n")).to.equal("");
      expect(normalizeNameForHash("\ufeffAlice\ufeff")).to.equal("\ufeffAlice\ufeff");
      expect(normalizePassphraseForHash("\ufeffsecret\ufeff")).to.equal("\ufeffsecret\ufeff");
    });

    it("converges only on boundary whitespace when deriving a seed identity", async function () {
      const personData = {
        fullName: "Ａlice　 Cafe\u0301",
        passphrase: "secret　 Cafe\u0301\t张·王",
        isBirthBC: false,
        birthYear: 1990,
        birthMonth: 1,
        birthDay: 1,
        gender: 1,
      };
      const baseHash = await computePersonHash({ personData });
      const trimmedHash = await computePersonHash({
        personData: {
          ...personData,
          fullName: `\u0085　${personData.fullName}\u00a0\n`,
          passphrase: `\u0085　${personData.passphrase}\u00a0\n`,
        },
      });
      const otherNameHash = await computePersonHash({
        personData: { ...personData, fullName: "Alice Café" },
      });
      const otherPassphraseHash = await computePersonHash({
        personData: { ...personData, passphrase: "secret　 Café\t张·王" },
      });

      expect(trimmedHash).to.equal(baseHash);
      expect(otherNameHash).not.to.equal(baseHash);
      expect(otherPassphraseHash).not.to.equal(baseHash);
    });

    it("should correctly compute person hash", async function () {
      const personData = {
        fullName: "TestPerson",
        passphrase: TEST_PASSPHRASE,
        isBirthBC: false,
        birthYear: 1990,
        birthMonth: 1,
        birthDay: 1,
        gender: 1,
      };

      const hash = await computePersonHash({ personData });

      expect(hash).to.be.a("string");
      expect(hash).to.match(/^0x[0-9a-f]{64}$/);
    });

    it("should produce same hash for same information", async function () {
      const personData = {
        fullName: "SamePerson",
        passphrase: TEST_PASSPHRASE,
        isBirthBC: false,
        birthYear: 1995,
        birthMonth: 6,
        birthDay: 15,
        gender: 2,
      };

      const hash1 = await computePersonHash({ personData });
      const hash2 = await computePersonHash({ personData });

      expect(hash1).to.equal(hash2);
    });

    it("should produce different hash for different names", async function () {
      const personData1 = {
        fullName: "PersonAlpha",
        passphrase: TEST_PASSPHRASE,
        isBirthBC: false,
        birthYear: 2000,
        birthMonth: 1,
        birthDay: 1,
        gender: 1,
      };

      const personData2 = { ...personData1, fullName: "PersonBeta" };

      const hash1 = await computePersonHash({ personData: personData1 });
      const hash2 = await computePersonHash({ personData: personData2 });

      expect(hash1).to.not.equal(hash2);
    });
  });

  describe("getPersonProgress", function () {
    function fixture() {
      const nftOwner = "0xaBc";
      return {
        nftOwner,
        personHash: ethers.id("resume"),
        deepFamily: {
          ownerOf: async () => nftOwner,
        },
        deepFamilyReader: {
          listVersionEndorsements: async () => ({
            totalVersions: 1n,
            items: [{ versionIndex: 1n, endorsementCount: 2n, latestTokenId: 52n, tokenCount: 52n }],
          }),
          listVersionTokens: async (_hash, _version, start, size) => ({
            totalCount: 52n,
            items: Array.from({ length: Number(size) }, (_, i) => ({
              tokenId: start + BigInt(i + 1), owner: "0xdef",
            })),
          }),
          getStoryState: async () => ({ count: 3 }),
        },
      };
    }

    it("resumes the newest signer-owned NFT even on an earlier page", async function () {
      const args = fixture();
      const read = args.deepFamilyReader.listVersionTokens;
      args.deepFamilyReader.listVersionTokens = async (...params) => {
        const page = await read(...params);
        if (params[2] === 0n) page.items.forEach((row) => { row.owner = args.nftOwner.toLowerCase(); });
        return page;
      };
      expect(await getPersonProgress(args)).to.deep.include({
        exists: true, tokenId: 2, owner: args.nftOwner, storyState: { count: 3 },
      });
    });

    it("allows a mint only after scanning all pages without finding a match", async function () {
      expect(await getPersonProgress(fixture())).to.include({ exists: true, tokenId: 0 });
    });

    it("reads version one and the mint count in one public page", async function () {
      const args = fixture();
      const page = args.deepFamilyReader.listVersionEndorsements;
      const calls = [];
      args.deepFamilyReader.listVersionEndorsements = async (...params) => {
        calls.push(params);
        return page();
      };
      expect(await getPersonProgress(args)).to.include({ totalVersions: 1, endorsementCount: 2 });
      expect(calls).to.deep.equal([[args.personHash, 0, 1, ethers.ZeroAddress]]);
      args.deepFamilyReader.listVersionEndorsements = async () => ({ items: [], totalVersions: 0n });
      expect(await getPersonProgress(args)).to.include({ exists: false, tokenId: 0 });
    });

    it("keeps standalone progress reads available without a Reader", async function () {
      const { personHash, deepFamily } = fixture();
      deepFamily.personVersionsCount = async () => 1n;
      deepFamily.personVersionAt = async () => ({ endorsementCount: 2n });
      deepFamily.versionTokenSummary = async () => ({ latestTokenId: 7n, tokenCount: 1n });
      expect(await getPersonProgress({ deepFamily, personHash })).to.include({
        exists: true, tokenId: 7, endorsementCount: 2,
      });
    });

    it("stops resume when the mint count is missing or changes during the scan", async function () {
      const args = fixture();
      const tokens = args.deepFamilyReader.listVersionTokens;
      args.deepFamilyReader.listVersionTokens = async (...params) => ({
        ...(await tokens(...params)), totalCount: 53n,
      });
      await expect(getPersonProgress(args)).to.be.rejectedWith("Incomplete NFT page");
      args.deepFamilyReader.listVersionEndorsements = async () => ({
        items: [{ versionIndex: 1n, endorsementCount: 2n, latestTokenId: 52n }], totalVersions: 1n,
      });
      await expect(getPersonProgress(args)).to.be.rejectedWith("Incomplete mint summary");
    });

    for (const failedOffset of [2n, 0n]) {
      it(`propagates a page failure at offset ${failedOffset} instead of minting again`, async function () {
        const args = fixture();
        const read = args.deepFamilyReader.listVersionTokens;
        args.deepFamilyReader.listVersionTokens = async (...params) => {
          if (params[2] === failedOffset) throw new Error("RPC unavailable");
          return read(...params);
        };
        await expect(getPersonProgress(args)).to.be.rejectedWith("RPC unavailable");
      });
    }

    it("rejects a short page and failed existence checks", async function () {
      const args = fixture();
      args.deepFamilyReader.listVersionTokens = async () => ({ items: [], totalCount: 52n });
      await expect(getPersonProgress(args)).to.be.rejectedWith("Incomplete NFT page");
      args.deepFamilyReader.listVersionEndorsements = async () => ({ items: [], totalVersions: 1n });
      await expect(getPersonProgress(args)).to.be.rejectedWith("Incomplete version page");
      args.deepFamilyReader.listVersionEndorsements = async () => { throw new Error("RPC unavailable"); };
      await expect(getPersonProgress(args)).to.be.rejectedWith("RPC unavailable");
    });
  });

  describe("checkPersonExists", function () {
    it("should return exists=false for non-existent person", async function () {
      const { deepFamily } = await setupSeedFixture();
      const personData = {
        fullName: `NonExistent_${Date.now()}`,
        passphrase: TEST_PASSPHRASE,
        isBirthBC: false,
        birthYear: 1980,
        birthMonth: 1,
        birthDay: 1,
        gender: 1,
      };

      const hash = await computePersonHash({ personData });
      const result = await checkPersonExists({ deepFamily, personHash: hash });

      expect(result.exists).to.be.false;
      expect(result.totalVersions).to.equal(0);
    });
  });

  describe("addPersonVersion", function () {
    it("should successfully add a new person", async function () {
      const { deepFamily, reader, signer } = await setupSeedFixture();
      const personData = {
        fullName: `NewPerson_${Date.now()}`,
        passphrase: TEST_PASSPHRASE,
        isBirthBC: false,
        birthYear: 1985,
        birthMonth: 3,
        birthDay: 10,
        gender: 1,
      };

      const result = await addPersonVersion({
        deepFamily,
        signer,
        personData,
      });

      expect(result.personHash).to.be.a("string");
      expect(result.personHash).to.match(/^0x[0-9a-f]{64}$/);
      expect(result.tx).to.exist;
      expect(result.receipt).to.exist;
      expect(result.identitySuiteId).to.equal(1);
      const versionDetails = await reader.getVersionDetails(result.personHash, 1, hre.ethers.ZeroAddress);
      expect(versionDetails.version.personHash).to.equal(result.personHash);
      const index = await ethers.getContractAt("DeepFamilyLineageIndex", await deepFamily.lineageIndex());
      expect((await index.versionParents(result.personHash, 1)).identitySuiteId).to.equal(BigInt(result.identitySuiteId));
      const addedTx = await ethers.provider.getTransaction(result.transactionHash);
      expect(deepFamily.interface.parseTransaction({ data: addedTx.data }).args).to.have.length(4);

      const checkResult = await checkPersonExists({
        deepFamily,
        personHash: result.personHash,
      });
      expect(checkResult.exists).to.be.true;
      expect(checkResult.totalVersions).to.equal(1);
    });

    it("should successfully add person with parent info", async function () {
      const { deepFamily, reader, signer } = await setupSeedFixture();
      const fatherData = {
        fullName: `Father_${Date.now()}`,
        passphrase: TEST_PASSPHRASE,
        isBirthBC: false,
        birthYear: 1960,
        birthMonth: 1,
        birthDay: 1,
        gender: 1,
      };

      const fatherResult = await addPersonVersion({
        deepFamily,
        signer,
        personData: fatherData,
      });

      const childData = {
        fullName: `Child_${Date.now()}`,
        passphrase: TEST_PASSPHRASE,
        isBirthBC: false,
        birthYear: 1990,
        birthMonth: 5,
        birthDay: 20,
        gender: 2,
      };

      const childResult = await addPersonVersion({
        deepFamily,
        signer,
        personData: childData,
        fatherData,
        fatherVersion: 1,
      });

      expect(childResult.personHash).to.be.a("string");
      expect(childResult.personHash).to.match(/^0x[0-9a-f]{64}$/);

      const versionDetails = await reader.getVersionDetails(childResult.personHash, 1, hre.ethers.ZeroAddress);
      const version = versionDetails[0];
      expect(version.fatherHash.toLowerCase()).to.equal(fatherResult.personHash.toLowerCase());
      expect(Number(version.fatherVersionIndex)).to.equal(1);
    });
  });

  describe("local mint avatar validation", function () {
    const file = new URL("./fixtures/avatar-256.jpg", import.meta.url);
    const jpeg = readFileSync(file);
    const frame = jpeg.indexOf(Buffer.from("ffc0", "hex"));
    const scan = jpeg.indexOf(Buffer.from("ffda", "hex"));
    const exif = Buffer.from("ffe10008457869660000", "hex");
    const withExif = Buffer.concat([jpeg.subarray(0, 20), exif, jpeg.subarray(20)]);

    it("preserves plain JFIF and stripped JPEG bytes and allows an omitted avatar", function () {
      expect(readMintAvatarFile(file)).to.equal(ethers.hexlify(jpeg));
      const stripped = Buffer.concat([jpeg.subarray(0, 2), jpeg.subarray(20)]);
      expect(normalizeMintAvatar(stripped)).to.equal(ethers.hexlify(stripped));
      expect(normalizeMintAvatar(ethers.hexlify(jpeg))).to.equal(ethers.hexlify(jpeg));
      expect(normalizeMintAvatar("0x")).to.equal("0x");
    });

    it("rejects metadata and malformed historical avatars before the first mint RPC", async function () {
      const changed = (offset, value) => {
        const bytes = Buffer.from(jpeg);
        bytes[offset] = value;
        return bytes;
      };
      let calls = 0;
      const archive = {
        getAddress: () => {
          calls++;
          throw new Error("unexpected RPC");
        },
      };
      for (const avatar of [
        ethers.hexlify(withExif),
        Buffer.concat([jpeg.subarray(0, 20), Buffer.from("ffe200040102", "hex"), jpeg.subarray(20)]),
        Buffer.concat([
          jpeg.subarray(0, -2),
          Buffer.from("fffe00040102", "hex"),
          jpeg.subarray(scan),
        ]),
        changed(6, 0), // non-JFIF APP0
        changed(19, 1), // JFIF thumbnail
        changed(frame + 6, 1), // height
        changed(frame + 8, 1), // width
        changed(frame + 2, 255), // invalid segment length
        changed(frame + 1, 0xdb), // missing frame
        changed(scan + 3, 2), // malformed scan
        jpeg.subarray(0, -1),
        "0x89504e47",
      ]) {
        await expect(mintPersonVersionNFT({ archive, avatar })).to.be.rejectedWith(/256x256 JPEG/);
      }
      await expect(mintPersonVersionNFT({ archive, avatar: "0xabc" })).to.be.rejectedWith(/hex/);
      for (const avatar of [Buffer.alloc(16385), "0x" + "ff".repeat(16385)]) {
        await expect(mintPersonVersionNFT({ archive, avatar })).to.be.rejectedWith(/16 KiB/);
      }
      expect(calls).to.equal(0);
    });

    it("rejects empty, oversized and EXIF files before the CLI connects", async function () {
      const dir = mkdtempSync(join(tmpdir(), "mint-avatar-"));
      const avatar = join(dir, "avatar.jpg");
      const originalCreate = hre.network.create;
      const run = () =>
        hre.tasks.getTask("mint-nft").run({
          avatar,
          person: ethers.ZeroHash,
          vindex: "1",
          fullname: "Avatar",
          birthyear: "1990",
          gender: "0",
        });
      try {
        hre.network.create = async () => {
          throw new Error("unexpected RPC");
        };
        writeFileSync(avatar, Buffer.alloc(0));
        await expect(run()).to.be.rejectedWith(/non-empty JPEG/);
        writeFileSync(avatar, Buffer.alloc(16385));
        await expect(run()).to.be.rejectedWith(/16 KiB/);
        writeFileSync(avatar, withExif);
        await expect(run()).to.be.rejectedWith(/256x256 JPEG/);
      } finally {
        hre.network.create = originalCreate;
        rmSync(dir, { recursive: true, force: true });
      }
    });
  });

  describe("endorseVersion and mintPersonVersionNFT", function () {
    async function createEndorsedPersonFixture() {
      const { deepFamily, reader, archive, token, signer, signerAddr } = await setupSeedFixture();
      const testPersonData = {
        fullName: `MintTestPerson_${Date.now()}`,
        passphrase: TEST_PASSPHRASE,
        isBirthBC: false,
        birthYear: 1975,
        birthMonth: 7,
        birthDay: 4,
        gender: 1,
      };

      const result = await addPersonVersion({
        deepFamily,
        signer,
        personData: testPersonData,
      });

      return {
        deepFamily,
        reader,
        archive,
        token,
        signer,
        signerAddr,
        testPersonData,
        testPersonHash: result.personHash,
      };
    }

    it("should successfully endorse a version", async function () {
      const { deepFamily, token, signer, signerAddr, testPersonHash } =
        await createEndorsedPersonFixture();
      const result = await endorseVersion({
        deepFamily,
        token,
        signer,
        personHash: testPersonHash,
        versionIndex: 1,
        autoApprove: true,
      });

      expect(result.tx).to.exist;
      expect(result.receipt).to.exist;
      expect(result.fee).to.be.a("bigint");

      const endorsedIndex = (await deepFamily.endorsementOf(testPersonHash, signerAddr)).versionIndex;
      expect(Number(endorsedIndex)).to.equal(1);
    });

    it("should successfully mint NFT", async function () {
      const { deepFamily, archive, token, signer, signerAddr, testPersonHash, testPersonData } =
        await createEndorsedPersonFixture();
      await endorseVersion({
        deepFamily,
        token,
        signer,
        personHash: testPersonHash,
        versionIndex: 1,
        autoApprove: true,
      });

      const supplementInfo = {
        birthPlace: "US-CA-San Francisco",
        isDeathBC: false,
        deathYear: 2050,
        deathMonth: 12,
        deathDay: 31,
        deathPlace: "US-CA-San Francisco",
        story: "Life story of test person",
      };

      const result = await mintPersonVersionNFT({
        deepFamily,
        archive,
        signer,
        personHash: testPersonHash,
        versionIndex: 1,
        disclosureMask: 5,
        basicInfo: testPersonData,
        supplementInfo,
      });

      expect(result.tx).to.exist;
      expect(result.receipt).to.exist;
      expect(result.tokenId).to.exist;

      const owner = await deepFamily.ownerOf(result.tokenId);
      expect(owner).to.equal(signerAddr);

      console.log(`    NFT minted, TokenID: ${result.tokenId}`);
    });

    it("rejects an explicit suite that differs from the selected version's indexed suite", async function () {
      const { deepFamily, archive, token, signer, testPersonHash, testPersonData } =
        await createEndorsedPersonFixture();
      await endorseVersion({ deepFamily, token, signer, personHash: testPersonHash, versionIndex: 1 });

      await expect(mintPersonVersionNFT({
        deepFamily, archive, signer, personHash: testPersonHash, versionIndex: 1, disclosureMask: 5,
        basicInfo: { ...testPersonData, identitySuiteId: 2 },
      })).to.be.rejectedWith("Provided identity suite does not match the target version");
      expect((await deepFamily.versionTokenSummary(testPersonHash, 1)).latestTokenId).to.equal(0n);
    });

    it("retains and resumes a confirmed mint when its NFT event cannot be verified", async function () {
      const { deepFamily, reader, archive, token, signer, testPersonHash, testPersonData } =
        await createEndorsedPersonFixture();
      await endorseVersion({
        deepFamily, token, signer, personHash: testPersonHash, versionIndex: 1, autoApprove: true,
      });
      // Keep the real submitted call and receipt while simulating an unusable event decoder.
      const withoutMintEvent = {
        archive: (...args) => deepFamily.archive(...args),
        lineageIndex: (...args) => deepFamily.lineageIndex(...args),
        personVersionsCount: (...args) => deepFamily.personVersionsCount(...args),
        endorsementOf: (...args) => deepFamily.endorsementOf(...args),
        connect: (runner) => deepFamily.connect(runner),
        target: deepFamily.target,
        interface: {parseLog: () => null},
      };
      await expect(mintPersonVersionNFT({
        deepFamily: withoutMintEvent, archive, signer, personHash: testPersonHash,
        versionIndex: 1, disclosureMask: 5, basicInfo: testPersonData, supplementInfo: {story: ""},
      })).to.be.rejected.and.eventually.satisfy((error) => {
        expect(error.transactionHash).to.match(/^0x[0-9a-f]{64}$/);
        expect(error.transactionConfirmed).to.equal(true);
        expect(error.verificationFailure).to.equal("mismatch");
        return true;
      });
      const resumed = await getPersonProgress({
        deepFamily, deepFamilyReader: reader, personHash: testPersonHash, nftOwner: signer.address,
      });
      expect(resumed.tokenId).to.be.greaterThan(0);
      expect(BigInt(resumed.tokenId)).to.equal((await deepFamily.versionTokenSummary(testPersonHash, 1)).latestTokenId);
      expect(resumed.owner).to.equal(signer.address);
      expect(resumed.storyState.totalRecords).to.equal(0n);
    });

    it("should not be able to mint NFT for non-endorsed version", async function () {
      const { deepFamily, archive, signer } = await setupSeedFixture();
      const newPersonData = {
        fullName: `NoEndorse_${Date.now()}`,
        passphrase: TEST_PASSPHRASE,
        isBirthBC: false,
        birthYear: 1988,
        birthMonth: 8,
        birthDay: 8,
        gender: 2,
      };

      const addResult = await addPersonVersion({
        deepFamily,
        signer,
        personData: newPersonData,
      });

      const supplementInfo = {
        birthPlace: "Test Place",
        isDeathBC: false,
        deathYear: 0,
        deathMonth: 0,
        deathDay: 0,
        deathPlace: "",
        story: "",
      };

      await expect(
        mintPersonVersionNFT({
          deepFamily,
          archive,
          signer,
          personHash: addResult.personHash,
          versionIndex: 1,
          disclosureMask: 5,
          basicInfo: newPersonData,
          supplementInfo,
        }),
      ).to.be.rejectedWith(/must endorse this version first/i);
    });
  });

  describe("complete workflow", function () {
    it("should complete full workflow from adding to minting", async function () {
      const { deepFamily, archive, token, signer } = await setupSeedFixture();
      const personData = {
        fullName: `FullWorkflow_${Date.now()}`,
        passphrase: TEST_PASSPHRASE,
        isBirthBC: false,
        birthYear: 1992,
        birthMonth: 11,
        birthDay: 15,
        gender: 2,
      };

      console.log(`    1. Adding person...`);
      const addResult = await addPersonVersion({
        deepFamily,
        signer,
        personData,
      });

      expect(addResult.personHash).to.exist;

      console.log(`    2. Verifying person exists...`);
      const existsResult = await checkPersonExists({
        deepFamily,
        personHash: addResult.personHash,
        versionIndex: 1,
      });

      expect(existsResult.exists).to.be.true;
      expect(existsResult.totalVersions).to.equal(1);

      console.log(`    3. Endorsing version...`);
      const endorseResult = await endorseVersion({
        deepFamily,
        token,
        signer,
        personHash: addResult.personHash,
        versionIndex: 1,
        autoApprove: true,
      });

      expect(endorseResult.tx).to.exist;

      console.log(`    4. Minting NFT...`);
      const supplementInfo = {
        birthPlace: "Workflow City",
        isDeathBC: false,
        deathYear: 2080,
        deathMonth: 12,
        deathDay: 31,
        deathPlace: "Workflow City",
        story: "Life story of complete workflow test",
      };

      const mintResult = await mintPersonVersionNFT({
        deepFamily,
        archive,
        signer,
        personHash: addResult.personHash,
        versionIndex: 1,
        disclosureMask: 5,
        basicInfo: personData,
        supplementInfo,
      });

      expect(mintResult.tokenId).to.exist;
      console.log(`    [ok] Workflow complete, TokenID: ${mintResult.tokenId}`);
    });
  });
});
