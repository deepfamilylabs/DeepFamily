import "../hardhat-test-setup.mjs";
import { randomBytes } from "node:crypto";
import { expect } from "chai";
import hre from "hardhat";
import { deployIntegratedFixture } from "./fixtures/integrated.mjs";
import { mintPerson, setupStubVerifiers } from "./helpers/testHelper.mjs";
import {
  encodeStoryRecord,
  inspectStoryEnvelope,
  STORY_ENVELOPE_HEADER_BYTES,
  readStoryRecord,
  STORY_ENVELOPE_SCHEMA_ID,
  STORY_BIOGRAPHY_SCHEMA_ID,
} from "@deepfamily/protocol-core";

const metadata = async (family, id) =>
  JSON.parse(Buffer.from((await family.tokenURI(id)).split(",")[1], "base64").toString("utf8"));

describe("Atomic compressed mint biography", function () {
  this.timeout(120_000);
  async function fixture() {
    const { deepFamily, archive } = await hre.networkHelpers.loadFixture(deployIntegratedFixture);
    const [owner, other] = await hre.ethers.getSigners();
    await setupStubVerifiers(hre.ethers, deepFamily);
    return { deepFamily, archive, owner, other };
  }
  it("uses the original public body only and keeps it across appends, sealing and transfer", async () => {
    const { deepFamily, archive, owner, other } = await fixture();
    const story = '  海棠 "小传"\n🌳 \\ \u0000  ';
    await mintPerson(hre.ethers, deepFamily, owner, null, "Hidden", {
      disclosureMask: 0,
      story,
      storyTitle: "Only in the archive",
    });
    const expected = { name: "#1", description: story };
    expect(await metadata(deepFamily, 1)).to.deep.equal(expected);
    const next = encodeStoryRecord({
      title: "",
      content: "Later",
      recordType: 1,
      attachmentURI: "",
    });
    await archive.appendStoryRecord(
      1,
      1,
      (await archive.storyState(1)).recordsHead,
      STORY_ENVELOPE_SCHEMA_ID,
      next,
      hre.ethers.keccak256(next),
    );
    await archive.sealStory(1, 2, (await archive.storyState(1)).recordsHead);
    await deepFamily.transferFrom(owner.address, other.address, 1);
    expect(await metadata(deepFamily, 1)).to.deep.equal(expected);
  });
  it("skips old biographies and malformed description envelopes without breaking tokenURI", async () => {
    const { deepFamily, owner } = await fixture();
    const current = encodeStoryRecord({
      title: "",
      content: "Old",
      recordType: 0,
      attachmentURI: "",
    });
    const legacy = Buffer.concat([
      current.subarray(0, STORY_ENVELOPE_HEADER_BYTES),
      inspectStoryEnvelope(current).body,
    ]);
    legacy[7] = 0;
    const invalidText = current.slice();
    invalidText[STORY_ENVELOPE_HEADER_BYTES + 2] = 0xff;
    const invalidLength = current.slice();
    invalidLength[STORY_ENVELOPE_HEADER_BYTES] = 3;
    let id = 0;
    for (const storyPayload of [legacy, invalidText, invalidLength, current.slice(0, 52)]) {
      id++;
      await mintPerson(hre.ethers, deepFamily, owner, null, "Test " + id, {
        storyPayload,
        disclosureMask: 0,
      });
      expect(await metadata(deepFamily, id)).to.deep.equal({ name: "#" + id });
    }
  });
  it("archives a biography beyond 256 bytes across segments with exact text, author and count", async () => {
    const { deepFamily, archive, owner } = await fixture();
    const story = `  中文\r\n${randomBytes(25_000).toString("base64")}\n😀 e\u0301  `;
    const storyTitle = "  人物简介 😀 e\u0301  ";
    await mintPerson(hre.ethers, deepFamily, owner, null, "Archive Biography", {
      story,
      storyTitle,
    });
    const ref = await archive.storyRecordRef(1n, 0n);
    expect(ref.schemaId).to.equal(STORY_BIOGRAPHY_SCHEMA_ID);
    expect(ref.author).to.equal(owner.address);
    expect(ref.blob.segmentCount).to.be.greaterThan(1n);
    const restored = await readStoryRecord({
      recordRef: ref,
      getCode: (address, block) => hre.ethers.provider.getCode(address, block),
    });
    expect(restored.decoded.title).to.equal(storyTitle);
    expect(restored.decoded.content).to.equal(story);
    expect(restored.decoded.recordType).to.equal(0);
    const excerpt = (await metadata(deepFamily, 1)).description;
    expect(excerpt).to.equal(Buffer.from(story).subarray(0, 509).toString() + "…");
    expect(Buffer.byteLength(excerpt)).to.equal(512);
    const state = await archive.storyState(1n);
    expect(state.totalRecords).to.equal(1n);
    expect(state.totalPayloadLength).to.equal(ref.blob.payloadLength);
    await expect(
      archive.appendStoryRecord(
        1n,
        1n,
        state.recordsHead,
        STORY_BIOGRAPHY_SCHEMA_ID,
        encodeStoryRecord({ title: "", content: "replacement", recordType: 0, attachmentURI: "" }),
        hre.ethers.ZeroHash,
      ),
    ).to.be.revertedWithCustomError(archive, "InvalidSchemaId");
    await archive.sealStory(1n, 1n, state.recordsHead);
    expect((await archive.storyState(1n)).isSealed).to.equal(true);
  });
  it("creates no empty biography; the first ordinary record has index zero and type one", async () => {
    const { deepFamily, archive, owner } = await fixture();
    await mintPerson(hre.ethers, deepFamily, owner, null, "Empty Biography");
    expect((await archive.storyState(1n)).totalRecords).to.equal(0n);
    const payload = encodeStoryRecord({
      title: "",
      content: "First ordinary story",
      recordType: 1,
      attachmentURI: "",
    });
    await archive.appendStoryRecord(
      1n,
      0n,
      hre.ethers.ZeroHash,
      STORY_ENVELOPE_SCHEMA_ID,
      payload,
      hre.ethers.keccak256(payload),
    );
    expect((await archive.storyRecordRef(1n, 0n)).schemaId).to.equal(STORY_ENVELOPE_SCHEMA_ID);
    expect(await metadata(deepFamily, 1)).not.to.have.property("description");
  });
  it("rolls the NFT assignment and Archive initialization back when the payload hash is wrong", async () => {
    const { deepFamily, archive, owner } = await fixture();
    await expect(
      mintPerson(hre.ethers, deepFamily, owner, null, "Rollback Biography", {
        story: "Exact original",
        expectedStoryPayloadHash: hre.ethers.ZeroHash,
      }),
    ).to.be.revertedWithCustomError(archive, "PayloadHashMismatch");
    expect(await deepFamily.tokenCounter()).to.equal(0n);
    expect((await archive.storyState(1n)).totalRecords).to.equal(0n);
    await mintPerson(hre.ethers, deepFamily, owner, null, "Retry Biography", {
      story: "Works after rollback",
    });
    expect(await deepFamily.tokenCounter()).to.equal(1n);
  });
  it("only DeepFamily may initialize, and initialization is consumed even for empty content", async () => {
    const [owner] = await hre.ethers.getSigners();
    const nft = await (await hre.ethers.getContractFactory("StoryNFTOwnerMock")).deploy();
    const archive = await (
      await hre.ethers.getContractFactory("DeepFamilyArchive")
    ).deploy(await nft.getAddress());
    await nft.setArchive(await archive.getAddress());
    await expect(
      archive.initializeStory(1n, owner.address, "0x", hre.ethers.keccak256("0x")),
    ).to.be.revertedWithCustomError(archive, "UnauthorizedCaller");
    for (const [tokenId, payload] of [
      [1n, "0x"],
      [2n, "0xab"],
    ]) {
      const hash = hre.ethers.keccak256(payload);
      await nft.initializeStory(tokenId, owner.address, payload, hash);
      await expect(
        nft.initializeStory(tokenId, owner.address, payload, hash),
      ).to.be.revertedWithCustomError(archive, "StoryAlreadyInitialized");
    }
  });
});
