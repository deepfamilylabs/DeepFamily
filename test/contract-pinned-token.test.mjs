import "../hardhat-test-setup.mjs";
import { expect } from "chai";
import hre from "hardhat";
import { deployIntegratedFixture } from "./fixtures/integrated.mjs";
import {
  makeAddPersonPublicSignals,
  makeStubProof,
  mintPerson,
  stubMintArgs,
  setupStubVerifiers,
} from "./helpers/testHelper.mjs";

describe("Per-wallet NFT display preferences", function () {
  async function fixture() {
    const { deepFamily: family, deepFamilyReader: reader } =
      await hre.networkHelpers.loadFixture(deployIntegratedFixture);
    const [author, viewer, other] = await hre.ethers.getSigners();
    await setupStubVerifiers(hre.ethers, family);
    const person = await mintPerson(hre.ethers, family, author, undefined, "Pinned person");
    const { personHash: hash } = person;
    const { latestTokenId: first } = await family.versionTokenSummary(hash, 1);
    return { family, reader, author, viewer, other, person, hash, first };
  }

  it("keeps a viewer's pin across mints, transfers and endorsements, then resumes following the latest", async () => {
    const { family, reader, author, viewer, other, person, hash, first } = await fixture();
    const mine = family.connect(viewer);
    const details = () => reader.connect(other).getVersionDetails(hash, 1, viewer.address);
    expect((await details()).pinnedTokenId).to.equal(0n);
    await expect(mine.setPinnedTokenId(hash, 1, first))
      .to.emit(family, "PinnedTokenChanged")
      .withArgs(hash, 1, viewer.address, first);
    expect(await family.endorsementOf(hash, viewer.address)).to.deep.equal([0n, 0n]);

    await family
      .connect(author)
      .mintPersonVersionNFT(
        ...(await stubMintArgs(hre.ethers, person.person)),
      );
    const { latestTokenId: second } = await family.versionTokenSummary(hash, 1);
    await family.connect(author).transferFrom(author.address, other.address, first);
    expect(second).to.be.gt(first);
    expect((await details()).latestTokenId).to.equal(second);
    expect((await details()).pinnedTokenId).to.equal(first);
    expect((await reader.connect(viewer).getVersionDetails(hash, 1, other.address)).pinnedTokenId).to.equal(0n);
    const page = await reader.connect(other).listVersionEndorsements(hash, 0, 10, viewer.address);
    expect(page.items.map((row) => row.pinnedTokenId)).to.deep.equal([first]);
    expect(page.items.map((row) => row.latestTokenId)).to.deep.equal([second]);

    await family.connect(other).setPinnedTokenId(hash, 1, second);
    await mine.endorseVersion(hash, 1, second, 0);
    expect((await details()).pinnedTokenId).to.equal(first);
    await mine.setPinnedTokenId(hash, 1, second);
    await mine.setPinnedTokenId(hash, 1, first);
    expect(await family.endorsementOf(hash, viewer.address)).to.deep.equal([1n, second]);
    expect((await family.tokenRecord(first)).cumulativeEndorsementCount).to.equal(0n);
    await mine.cancelEndorsement(hash, 1, second);
    expect(await family.pinnedTokenIdOf(hash, 1, viewer.address)).to.equal(first);
    await expect(mine.setPinnedTokenId(hash, 1, 0))
      .to.emit(family, "PinnedTokenChanged")
      .withArgs(hash, 1, viewer.address, 0);
    expect((await details()).pinnedTokenId).to.equal(0n);
    expect((await details()).latestTokenId).to.equal(second);
    expect(await family.pinnedTokenIdOf(hash, 1, other.address)).to.equal(second);
  });

  it("rejects missing versions and unrelated NFTs without changing an existing pin", async () => {
    const { family, reader, author, viewer, person, hash, first } = await fixture();
    const mine = family.connect(viewer);
    await mine.setPinnedTokenId(hash, 1, first);
    await expect(mine.setPinnedTokenId(hre.ethers.ZeroHash, 1, 0)).to.be.revertedWithCustomError(
      family,
      "InvalidPersonHash",
    );
    for (const index of [0, 2]) {
      await expect(mine.setPinnedTokenId(hash, index, 0)).to.be.revertedWithCustomError(
        family,
        "InvalidVersionIndex",
      );
    }
    const other = await mintPerson(hre.ethers, family, author, undefined, "Other person");
    const { latestTokenId } = await family.versionTokenSummary(other.personHash, 1);
    for (const id of [latestTokenId, 999n]) {
      await expect(mine.setPinnedTokenId(hash, 1, id)).to.be.revertedWithCustomError(
        family,
        "InvalidPinnedToken",
      );
    }
    await family
      .connect(author)
      .addPersonVersion(
        makeStubProof(),
        makeAddPersonPublicSignals(person.identityCommitment, author.address, {
          fatherIdentityCommitment: 1234n,
        }),
        0,
        0,
      );
    await expect(mine.setPinnedTokenId(hash, 2, first)).to.be.revertedWithCustomError(
      family,
      "InvalidPinnedToken",
    );
    expect(
      (await reader.listVersionEndorsements(hash, 0, 2, viewer.address)).items.map((row) => row.pinnedTokenId),
    ).to.deep.equal([first, 0n]);
  });
});
