import { readFileSync } from "node:fs";
import { encodeStoryRecord } from "@deepfamily/protocol-core";
import "../hardhat-test-setup.mjs";
import { expect } from "chai";
import hre from "hardhat";
import { deployIntegratedFixture } from "./fixtures/integrated.mjs";
import {
  setupStubVerifiers,
  addPerson,
  mintPerson,
  stubMintArgs,
  computeDisclosureBinding,
  computeIdentityCommitment,
  makeTestPerson,
  packBirthGenderField,
} from "./helpers/testHelper.mjs";

const avatar = readFileSync(new URL("./fixtures/avatar-256.jpg", import.meta.url));
const decodeUri = (uri) => Buffer.from(uri.split(",")[1], "base64").toString("utf8");
const readMetadata = async (family, id) => JSON.parse(decodeUri(await family.tokenURI(id)));

describe("Mint NFT Tests", function () {
  this.timeout(60_000);

  async function baseSetup() {
    const { deepFamily, deepFamilyReader: reader } =
      await hre.networkHelpers.loadFixture(deployIntegratedFixture);
    const [signer] = await hre.ethers.getSigners();
    await setupStubVerifiers(hre.ethers, deepFamily);
    return { deepFamily, reader, signer };
  }

  async function prepare(endorse = true) {
    const setup = await baseSetup();
    const { deepFamily, signer } = setup;
    const person = makeTestPerson("Mint Subject", { birthMonth: 3, birthDay: 5, gender: 255 });
    const personHash = await addPerson(hre.ethers, deepFamily, signer, null, { person });
    if (endorse) await deepFamily.connect(signer).endorseVersion(personHash, 1, 0, 0);
    const args = (options = {}, caller = signer.address) =>
      stubMintArgs(hre.ethers, deepFamily, caller, person, options);
    return { ...setup, person, personHash, args };
  }

  it("initializes biography before the receiver callback and rolls it back on rejection", async () => {
    const { deepFamily, signer, personHash, args } = await prepare();
    const archive = await hre.ethers.getContractAt("DeepFamilyArchive", await deepFamily.archive());
    const receiver = await (
      await hre.ethers.getContractFactory("MintBiographyReceiver")
    ).deploy(await archive.getAddress());
    const address = await receiver.getAddress();
    const token = await hre.ethers.getContractAt(
      "DeepFamilyToken",
      await deepFamily.DEEP_FAMILY_TOKEN_CONTRACT(),
    );
    const fee = await token.recentReward();
    if (fee > 0n) await token.connect(signer).transfer(address, fee);
    await receiver.execute(
      await token.getAddress(),
      token.interface.encodeFunctionData("approve", [
        await deepFamily.getAddress(),
        hre.ethers.MaxUint256,
      ]),
    );
    await receiver.execute(
      await deepFamily.getAddress(),
      deepFamily.interface.encodeFunctionData("endorseVersion", [personHash, 1, 0, fee]),
    );
    const payload = encodeStoryRecord({
      title: "",
      content: "Original biography before the receiver callback",
      recordType: 0,
      attachmentURI: "",
    });
    const data = deepFamily.interface.encodeFunctionData(
      "mintPersonVersionNFT",
      await args({ storyPayload: payload, avatar }, address),
    );
    await receiver.setRejectReceipt(true);
    await expect(receiver.execute(await deepFamily.getAddress(), data)).to.be.revertedWith(
      "receiver rejected mint",
    );
    expect(await deepFamily.tokenCounter()).to.equal(0n);
    expect((await archive.storyState(1n)).totalRecords).to.equal(0n);
    expect(await deepFamily.cumulativeDisclosureMaskByPerson(personHash)).to.equal(0n);
    await receiver.setRejectReceipt(false);
    await receiver.execute(await deepFamily.getAddress(), data);
    expect(await receiver.recordsAtReceipt()).to.equal(1n);
    expect(await receiver.authorAtReceipt()).to.equal(address);
    expect((await archive.storyState(1n)).isSealed).to.equal(true);
  });

  it("fails mint before endorsement", async () => {
    const { deepFamily, args } = await prepare(false);
    await expect(deepFamily.mintPersonVersionNFT(...(await args()))).to.be.revertedWithCustomError(
      deepFamily,
      "MustEndorseVersionFirst",
    );
  });

  it("mints NFT and sets mappings", async () => {
    const { deepFamily, signer } = await baseSetup();
    const FULLNAME = "Mint Subject";
    const person = makeTestPerson(FULLNAME, {
      isBirthBC: false,
      birthYear: 1999,
      birthMonth: 0,
      birthDay: 0,
      gender: 1,
    });
    const identityCommitment = computeIdentityCommitment(hre.ethers, FULLNAME, person, 1);

    const { personHash } = await mintPerson(
      hre.ethers,
      deepFamily,
      signer,
      identityCommitment,
      FULLNAME,
      {
        disclosureMask: 63,
        birthPlace: "City",
        story: "Story",
      },
    );

    const tokenCounter = await deepFamily.tokenCounter();
    expect(tokenCounter).to.equal(1n);
    expect(await deepFamily.tokenRecord(1n)).to.deep.equal([personHash, 1n, 0n]);
    expect(await deepFamily.versionTokenSummary(personHash, 1n)).to.deep.equal([1n, 1n]);
  });

  it("mints repeatedly on the same version and reads its NFTs in mint order", async () => {
    const { deepFamily, reader, signer } = await baseSetup();
    const [, second] = await hre.ethers.getSigners();
    const { person, personHash } = await mintPerson(
      hre.ethers,
      deepFamily,
      signer,
      null,
      "Double Mint",
      { disclosureMask: 2 },
    );
    await deepFamily.connect(signer).mintPersonVersionNFT(
      ...(await stubMintArgs(hre.ethers, deepFamily, signer.address, person, {
        disclosureMask: 33,
        birthPlace: "Shenzhen",
      })),
    );
    await deepFamily.connect(second).endorseVersion(personHash, 1, 0, 0);
    await deepFamily.connect(second).mintPersonVersionNFT(
      ...(await stubMintArgs(hre.ethers, deepFamily, second.address, person, {
        disclosureMask: 0,
      })),
    );
    expect(await deepFamily.cumulativeDisclosureMaskByPerson(personHash)).to.equal(3n);
    expect((await deepFamily.getNFTProfile(3)).disclosureMask).to.equal(0n);
    expect(await readMetadata(deepFamily, 3)).to.deep.equal({ name: "#3" });

    const details = await reader.getVersionDetails(personHash, 1);
    expect(details.latestTokenId).to.equal(3n);
    expect(details.tokenCount).to.equal(3n);
    expect(details.version.endorsementCount).to.equal(2n);
    expect(await deepFamily.versionTokenSummary(personHash, 1)).to.deep.equal([3n, 3n]);
    const first = await reader.listVersionTokens(personHash, 1, 0, 2);
    expect(first.tokenIds).to.deep.equal([1n, 2n]);
    expect(first.owners).to.deep.equal([signer.address, signer.address]);
    expect(first.cumulativeEndorsementCounts).to.deep.equal([0n, 0n]);
    expect(first.totalCount).to.equal(3n);
    expect(first.hasMore).to.equal(true);
    const last = await reader.listVersionTokens(personHash, 1, first.nextOffset, 2);
    expect(last.tokenIds).to.deep.equal([3n]);
    expect(last.owners).to.deep.equal([second.address]);
    expect(last.hasMore).to.equal(false);
    const nft = await reader.getNFTDetails(2);
    expect(nft.version).to.deep.equal(details.version);
    expect(nft.version.personHash).to.equal(personHash);
    expect(nft.version.versionIndex).to.equal(1n);
    expect(nft.profile.identity.fullName).to.equal("Double Mint");
    expect(nft).to.have.length(3);
    expect((await readMetadata(deepFamily, 2)).name).to.equal("Double Mint");
    expect(nft.cumulativeEndorsementCount).to.equal(0n);
    const empty = await reader.listVersionTokens(personHash, 1, 3, 2);
    expect(empty.totalCount).to.equal(3n);
    expect(empty.tokenIds).to.deep.equal([]);
    await expect(reader.listVersionTokens(personHash, 1, 0, 201)).to.be.revertedWithCustomError(
      reader,
      "PageSizeExceedsLimit",
    );
  });

  it("checks Gregorian dates on the public tuple and accepts partial dates", async () => {
    const { deepFamily, args } = await prepare();
    for (const [deathYear, deathMonth, deathDay, isDeathBC] of [
      [2001, 2, 29, false],
      [1900, 2, 29, false],
      [2000, 2, 30, false],
      [0, 2, 30, false],
      [0, 11, 31, false],
      [4, 2, 29, true],
    ]) {
      const input = await args({ disclosureMask: 448 });
      Object.assign(input[4].supplement, { deathYear, deathMonth, deathDay, isDeathBC });
      await expect(deepFamily.mintPersonVersionNFT(...input)).to.be.revertedWithCustomError(
        deepFamily,
        "InvalidDisclosure",
      );
    }
    const invalidBirth = await args({ disclosureMask: 28 });
    Object.assign(invalidBirth[4].identity, { birthYear: 2001, birthMonth: 2, birthDay: 29 });
    await expect(deepFamily.mintPersonVersionNFT(...invalidBirth)).to.be.revertedWithCustomError(
      deepFamily,
      "InvalidDisclosure",
    );
    for (const [disclosureMask, deathYear, deathMonth, deathDay, isDeathBC] of [
      [448, 2000, 2, 29, false],
      [448, 1, 2, 29, true],
      [384, 2001, 2, 29, false],
      [256, 2001, 4, 31, false],
    ]) {
      await deepFamily.mintPersonVersionNFT(
        ...(await args({ disclosureMask, deathYear, deathMonth, deathDay, isDeathBC })),
      );
    }
    expect((await deepFamily.getNFTProfile(3)).supplement.deathYear).to.equal(0n);
    expect((await deepFamily.getNFTProfile(4)).supplement.deathMonth).to.equal(0n);
  });

  it("includes an image only on the token with an uploaded portrait", async () => {
    const { deepFamily, args, reader } = await prepare();
    await deepFamily.mintPersonVersionNFT(...(await args({ disclosureMask: 992 })));
    const unknown = await readMetadata(deepFamily, 1);
    expect(unknown.name).to.equal("#1");
    expect(unknown.attributes.map(({ value }) => value)).to.deep.equal(Array(5).fill("Unknown"));
    await deepFamily.mintPersonVersionNFT(...(await args({ disclosureMask: 1 })));
    const named = await readMetadata(deepFamily, 2);
    expect(named.name).to.equal("Mint Subject");
    expect(named.attributes).to.deep.equal([{ trait_type: "Full Name", value: "Mint Subject" }]);
    await deepFamily.mintPersonVersionNFT(
      ...(await args({ disclosureMask: 0, nickname: "海棠", avatar })),
    );
    const alias = await readMetadata(deepFamily, 3);
    expect(alias.name).to.equal("海棠");
    expect(alias.attributes).to.deep.equal([{ trait_type: "Nickname", value: "海棠" }]);
    await deepFamily.mintPersonVersionNFT(...(await args({ disclosureMask: 0, nickname: "海棠" })));
    const withoutPortrait = await readMetadata(deepFamily, 4);
    expect(withoutPortrait.name).to.equal("海棠");
    for (const metadata of [unknown, named, withoutPortrait]) {
      expect(metadata).to.have.all.keys("name", "attributes");
    }
    expect(alias).to.have.all.keys("name", "image", "attributes");
    const svg = decodeUri(alias.image);
    expect(svg).to.include("data:image/jpeg;base64," + avatar.toString("base64"));
    expect(svg).not.to.include("<text").and.not.to.include("<rect");
    expect(svg).not.to.include("Mint Subject").and.not.to.include("海棠");
    const empty = (await reader.getNFTDetails(4)).profile.avatar;
    expect(empty.pointer).to.equal(hre.ethers.ZeroAddress);
    expect(empty.payloadLength).to.equal(0n);
    const details = await reader.getNFTDetails(3);
    expect(details).not.to.have.property("nftTokenURI");
    expect(details.profile.avatar.payloadHash).to.equal(hre.ethers.keccak256(avatar));
    expect(await reader.getNFTDetails.estimateGas(3)).to.be.lessThan(150000n);
  });

  it("prefers the disclosed name over a nickname across all eight name and portrait combinations", async () => {
    const { deepFamily, args } = await prepare();
    expect(await deepFamily.name()).to.equal("DeepFamily");
    expect(await deepFamily.symbol()).to.equal("Family");
    let id = 0;
    for (const portrait of ["0x", avatar]) {
      for (const disclosureMask of [0, 1]) {
        for (const nickname of ["", "海棠"]) {
          await deepFamily.mintPersonVersionNFT(
            ...(await args({ disclosureMask, nickname, avatar: portrait })),
          );
          const metadata = await readMetadata(deepFamily, ++id);
          const traits = [];
          if (disclosureMask) traits.push({ trait_type: "Full Name", value: "Mint Subject" });
          if (nickname) traits.push({ trait_type: "Nickname", value: nickname });
          const expected = { name: disclosureMask ? "Mint Subject" : nickname || "#" + id };
          if (traits.length) expected.attributes = traits;
          if (portrait !== "0x") {
            expect(decodeUri(metadata.image)).to.include(avatar.toString("base64"));
            expected.image = metadata.image;
          }
          expect(metadata).to.deep.equal(expected);
        }
      }
    }
  });

  it("keeps partial dates, unknown components and era at their disclosed precision", async () => {
    const { deepFamily, args } = await prepare();
    const cases = [
      [4, [["Birth Year", "1999"]]],
      [8, [["Birth Month", "3"]]],
      [12, [["Birth Date", "1999-03"]]],
      [16, [["Birth Day", "5"]]],
      [
        20,
        [
          ["Birth Year", "1999"],
          ["Birth Day", "5"],
        ],
      ],
      [24, [["Birth Month and Day", "03-05"]]],
      [28, [["Birth Date", "1999-03-05"]]],
    ];
    for (const [mask, values] of cases) {
      await deepFamily.mintPersonVersionNFT(...(await args({ disclosureMask: mask })));
      const meta = await readMetadata(deepFamily, await deepFamily.tokenCounter());
      expect(meta.attributes).to.deep.equal(
        values.map(([trait_type, value]) => ({ trait_type, value })),
      );
    }
    for (const [month, expected] of [
      [3, [{ trait_type: "Death Date", value: "551-03-05 BC" }]],
      [
        0,
        [
          { trait_type: "Death Year", value: "551 BC" },
          { trait_type: "Death Month", value: "Unknown" },
          { trait_type: "Death Day", value: "5" },
        ],
      ],
    ]) {
      await deepFamily.mintPersonVersionNFT(
        ...(await args({
          disclosureMask: 448,
          deathYear: 551,
          isDeathBC: true,
          deathMonth: month,
          deathDay: 5,
        })),
      );
      const meta = await readMetadata(deepFamily, await deepFamily.tokenCounter());
      expect(meta.attributes).to.deep.equal(expected);
    }
  });

  it("returns no artwork for an empty avatar reference", async () => {
    const { nftArtworkRenderer } = await hre.networkHelpers.loadFixture(deployIntegratedFixture);
    const empty = [hre.ethers.ZeroHash, hre.ethers.ZeroAddress, 0, 0];
    expect(await nftArtworkRenderer.image(46, empty)).to.equal("0x");
  });

  it("only accepts a renderer implementing the artwork interface", async () => {
    const { deepFamily, nftArtworkRenderer, deepFamilyReader } =
      await hre.networkHelpers.loadFixture(deployIntegratedFixture);
    const [owner, other] = await hre.ethers.getSigners();
    const initial = await nftArtworkRenderer.getAddress();
    expect(await deepFamily.artworkRenderer()).to.equal(initial);
    expect(await deepFamily.supportsInterface("0x49064906")).to.equal(true);
    expect(await deepFamily.supportsInterface("0x80ac58cd")).to.equal(true);
    for (const candidate of [
      hre.ethers.ZeroAddress,
      owner.address,
      await deepFamilyReader.getAddress(),
      await deepFamily.archive(),
    ]) {
      await expect(deepFamily.setArtworkRenderer(candidate)).to.be.revertedWithCustomError(
        deepFamily,
        "InvalidArtworkRenderer",
      );
    }
    const replacement = await hre.ethers.deployContract("NFTArtworkRendererMock");
    const next = await replacement.getAddress();
    await expect(deepFamily.connect(other).setArtworkRenderer(next)).to.be.revertedWithCustomError(
      deepFamily,
      "OwnableUnauthorizedAccount",
    );
    expect(await deepFamily.artworkRenderer()).to.equal(initial);
    await expect(deepFamily.setArtworkRenderer(next))
      .to.emit(deepFamily, "ArtworkRendererUpdated")
      .withArgs(initial, next)
      .and.not.to.emit(deepFamily, "BatchMetadataUpdate");
    await expect(deepFamily.setArtworkRenderer(next)).not.to.emit(
      deepFamily,
      "ArtworkRendererUpdated",
    );
  });

  it("skips the replacement renderer for existing and future NFTs without portraits", async () => {
    const { deepFamily, args } = await prepare();
    await deepFamily.mintPersonVersionNFT(...(await args({ disclosureMask: 0 })));
    await deepFamily.mintPersonVersionNFT(
      ...(await args({ disclosureMask: 1, nickname: "海棠", avatar })),
    );
    const ids = [1, 2];
    const snapshots = await Promise.all(
      ids.map(async (id) => ({
        owner: await deepFamily.ownerOf(id),
        profile: await deepFamily.getNFTProfile(id),
        metadata: await readMetadata(deepFamily, id),
      })),
    );
    const initial = await deepFamily.artworkRenderer();
    const next = await (await hre.ethers.deployContract("NFTArtworkRendererMock")).getAddress();
    const [, a, b] = await hre.ethers.getSigners();
    const multisig = await hre.ethers.deployContract("TwoOfTwoMultisigMock", [
      a.address,
      b.address,
    ]);
    const delay = 3600;
    const timelock = await hre.ethers.deployContract("GovernanceTimelock", [
      delay,
      await multisig.getAddress(),
    ]);
    const governance = await timelock.getAddress();
    await deepFamily.transferOwnership(governance);
    await expect(deepFamily.setArtworkRenderer(next)).to.be.revertedWithCustomError(
      deepFamily,
      "OwnableUnauthorizedAccount",
    );
    const operation = [
      await deepFamily.getAddress(),
      0,
      deepFamily.interface.encodeFunctionData("setArtworkRenderer", [next]),
      hre.ethers.ZeroHash,
      hre.ethers.id("replace-artwork"),
    ];
    const schedule = timelock.interface.encodeFunctionData("schedule", [...operation, delay]);
    await multisig.connect(a).submit(governance, 0, schedule);
    await multisig.connect(b).approveAndExecute(0);
    const execute = timelock.interface.encodeFunctionData("execute", operation);
    await multisig.connect(a).submit(governance, 0, execute);
    await expect(multisig.connect(b).approveAndExecute(1)).to.be.revertedWithCustomError(
      multisig,
      "TransactionFailed",
    );
    expect(await deepFamily.artworkRenderer()).to.equal(initial);
    await hre.networkHelpers.time.increase(delay);
    await expect(multisig.connect(b).approveAndExecute(1))
      .to.emit(deepFamily, "ArtworkRendererUpdated")
      .withArgs(initial, next)
      .and.to.emit(deepFamily, "BatchMetadataUpdate")
      .withArgs(1, 2);
    expect(await deepFamily.artworkRenderer()).to.equal(next);
    for (const [index, id] of ids.entries()) {
      const before = snapshots[index];
      const after = await readMetadata(deepFamily, id);
      if (id === 1) {
        expect(after).not.to.have.property("image");
        expect(after).to.deep.equal(before.metadata);
      } else {
        expect(after.image).not.to.equal(before.metadata.image);
        expect(decodeUri(after.image)).to.include(">uploaded<");
        expect(after).to.deep.equal({ ...before.metadata, image: after.image });
      }
      expect(await deepFamily.ownerOf(id)).to.equal(before.owner);
      expect(await deepFamily.getNFTProfile(id)).to.deep.equal(before.profile);
    }
    await deepFamily.mintPersonVersionNFT(...(await args({ disclosureMask: 0 })));
    const minted = await readMetadata(deepFamily, 3);
    expect(minted.name).to.equal("#3");
    expect(minted).not.to.have.property("image");
    await deepFamily.mintPersonVersionNFT(...(await args({ disclosureMask: 0, avatar })));
    expect(decodeUri((await readMetadata(deepFamily, 4)).image)).to.include(">uploaded<");
  });

  it("rejects invalid masks, noncanonical hidden values and missing public names", async () => {
    const { deepFamily, args } = await prepare();
    for (const [path, value] of [
      ["disclosureMask", 1024],
      ["disclosureMask", 1],
      ["identity.fullName", "Leak"],
      ["identity.gender", 1],
      ["identity.isBirthBC", true],
      ["identity.birthDay", 1],
      ["identity.birthMonth", 1],
      ["identity.birthYear", 2020],
      ["supplement.birthPlace", "test"],
      ["supplement.deathYear", 1990],
      ["supplement.deathMonth", 2],
      ["supplement.deathDay", 1],
      ["supplement.isDeathBC", true],
      ["supplement.deathPlace", "test"],
    ]) {
      const a = await args({ disclosureMask: 0 });
      const [key, prop] = path.split(".");
      if (prop) a[4][key][prop] = value;
      else a[4][key] = value;
      await expect(deepFamily.mintPersonVersionNFT(...a), path).to.be.revertedWithCustomError(
        deepFamily,
        "InvalidDisclosure",
      );
    }
    for (const [key, v] of [
      ["birthMonth", 13],
      ["birthDay", 32],
    ]) {
      const a = await args();
      a[4].identity[key] = v;
      await expect(deepFamily.mintPersonVersionNFT(...a)).to.be.revertedWithCustomError(
        deepFamily,
        "InvalidDisclosure",
      );
    }
  });

  it("rejects a changed profile, biography, minter or future cutoff", async () => {
    const { deepFamily, args } = await prepare();
    const a = await args({ disclosureMask: 1023, nickname: "A" });
    for (const change of [
      (p) => (p.identity.fullName = "other"),
      (p) => (p.nickname = "B"),
      (p) => (p.supplement.deathYear = 2000),
      (p) => (p.disclosureMask = 511),
    ]) {
      const altered = structuredClone(a);
      change(altered[4]);
      await expect(deepFamily.mintPersonVersionNFT(...altered)).to.be.revertedWithCustomError(
        deepFamily,
        "BasicInfoMismatch",
      );
    }
    const future = structuredClone(a);
    future[3] += 10000;
    await expect(deepFamily.mintPersonVersionNFT(...future)).to.be.revertedWithCustomError(
      deepFamily,
      "InvalidBirthCutoff",
    );
    const [, other] = await hre.ethers.getSigners();
    await expect(
      deepFamily.connect(other).mintPersonVersionNFT(...a),
    ).to.be.revertedWithCustomError(deepFamily, "CallerMismatch");
    const changedStory = structuredClone(a);
    changedStory[6] = encodeStoryRecord({
      title: "",
      content: "Different biography",
      recordType: 0,
      attachmentURI: "",
    });
    changedStory[7] = hre.ethers.keccak256(changedStory[6]);
    await expect(deepFamily.mintPersonVersionNFT(...changedStory)).to.be.revertedWithCustomError(
      deepFamily,
      "BasicInfoMismatch",
    );
    await deepFamily.mintPersonVersionNFT(...a);
  });

  it("escapes self-reported text, embeds the submitted JPEG and freezes the profile across transfer", async () => {
    const { deepFamily, args, signer } = await prepare();
    const nickname = '山&<script>"🚀';
    const a = await args({ nickname, avatar, disclosureMask: 0 });
    await deepFamily.mintPersonVersionNFT(...a);
    const profile = await deepFamily.getNFTProfile(1);
    expect(profile.avatar.payloadHash).to.equal(hre.ethers.keccak256(avatar));
    expect(await hre.ethers.provider.getCode(profile.avatar.pointer)).to.equal(
      "0x00" + avatar.toString("hex"),
    );
    const meta = await readMetadata(deepFamily, 1);
    expect(meta.name).to.equal(nickname);
    const svg = decodeUri(meta.image);
    expect(svg).to.include("data:image/jpeg;base64," + avatar.toString("base64"));
    expect(svg).not.to.include("山").and.not.to.include("<script>");
    const [, other] = await hre.ethers.getSigners();
    await deepFamily.transferFrom(signer.address, other.address, 1);
    expect(await readMetadata(deepFamily, 1)).to.deep.equal(meta);
    expect(deepFamily.interface.hasFunction("updateTokenURI")).to.equal(false);
  });

  it("enforces UTF-8 byte lengths and avatar restrictions before saving a profile", async () => {
    const { deepFamily, args } = await prepare();
    const a = await args();
    a[4].nickname = "云".repeat(43);
    await expect(deepFamily.mintPersonVersionNFT(...a)).to.be.revertedWithCustomError(
      deepFamily,
      "InvalidNickname",
    );
    for (const image of [
      hre.ethers.toUtf8Bytes("<svg onload='bad'/>"),
      new Uint8Array(16385),
      Buffer.concat([Buffer.from("ffd8ffe10004abcd", "hex"), avatar.subarray(2)]),
    ]) {
      await expect(
        deepFamily.mintPersonVersionNFT(...(await args({ avatar: image }))),
      ).to.be.revertedWithCustomError(deepFamily, "InvalidAvatar");
    }
  });

  it("mints successfully with consistent inputs", async () => {
    const { deepFamily, signer } = await baseSetup();
    const FULLNAME = "Consistent Mint";
    const identityCommitment = null;

    const { personHash } = await mintPerson(
      hre.ethers,
      deepFamily,
      signer,
      identityCommitment,
      FULLNAME,
    );

    const tokenCounter = await deepFamily.tokenCounter();
    expect(tokenCounter).to.equal(1n);
    expect((await deepFamily.tokenRecord(1n)).personHash).to.equal(personHash);
    expect((await deepFamily.versionTokenSummary(personHash, 1n)).latestTokenId).to.equal(1n);
  });

  it("mints successfully when fullname is canonicalized before proof/calldata submission", async () => {
    const { deepFamily, signer } = await baseSetup();
    const FULLNAME = "  Alice　Smith  ";
    const identityCommitment = null;

    const { receipt } = await mintPerson(
      hre.ethers,
      deepFamily,
      signer,
      identityCommitment,
      FULLNAME,
    );

    expect(receipt?.status).to.equal(1);
    expect(await deepFamily.tokenCounter()).to.equal(1n);
  });

  it("supports a non-default atomic identity suite on mint", async () => {
    const { deepFamily, signer } = await baseSetup();
    const FULLNAME = "Versioned Mint";

    const { receipt } = await mintPerson(hre.ethers, deepFamily, signer, null, FULLNAME, {
      selfSuiteId: 2,
    });

    expect(receipt?.status).to.equal(1);
    expect(await deepFamily.tokenCounter()).to.equal(1n);
  });

  it("allows another supported nonzero identity suite on mint", async () => {
    const { deepFamily, signer } = await baseSetup();

    const { receipt } = await mintPerson(hre.ethers, deepFamily, signer, null, "Suite 999 Mint", {
      selfSuiteId: 999,
    });

    expect(receipt?.status).to.equal(1);
    expect(await deepFamily.tokenCounter()).to.equal(1n);
  });

  describe("Birth field canonical encoding", () => {
    for (const gender of [0, 1, 2, 3, 128, 255]) {
      it("accepts uint8 gender " + gender, async () => {
        const { deepFamily, signer } = await baseSetup();
        await mintPerson(hre.ethers, deepFamily, signer, null, "Person", { gender });
        expect((await deepFamily.getNFTProfile(1)).identity.gender).to.equal(BigInt(gender));
        const meta = await readMetadata(deepFamily, 1);
        expect(meta.attributes.find((a) => a.trait_type === "Gender").value).to.equal(
          ["Unknown", "Male", "Female", "Other"][gender] ?? `Custom (${gender})`,
        );
      });
    }

    it("keeps the former day/gender alias distinct after packing", () => {
      const fullName = "Packed Birth Alias";
      const canonicalBasicInfo = {
        isBirthBC: false,
        birthYear: 1999,
        birthMonth: 1,
        birthDay: 1,
        gender: 1,
      };
      const collidingCandidateBasicInfo = {
        ...canonicalBasicInfo,
        birthDay: 0,
        gender: 129,
      };

      expect(packBirthGenderField(canonicalBasicInfo)).to.not.equal(
        packBirthGenderField(collidingCandidateBasicInfo),
      );
      expect(computeDisclosureBinding(hre.ethers, fullName, canonicalBasicInfo, 1)).to.not.equal(
        computeDisclosureBinding(hre.ethers, fullName, collidingCandidateBasicInfo, 1),
      );
      expect(computeIdentityCommitment(hre.ethers, fullName, canonicalBasicInfo, 1)).to.not.equal(
        computeIdentityCommitment(hre.ethers, fullName, collidingCandidateBasicInfo, 1),
      );
    });
  });
});
