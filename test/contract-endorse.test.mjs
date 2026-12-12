import "../hardhat-test-setup.mjs";
import { expect } from "chai";
import hre from "hardhat";
import { deployIntegratedFixture } from "./fixtures/integrated.mjs";
import {
  setupStubVerifiers,
  addPerson,
  computeDisclosureBinding,
  computeProfileIdentityCommitment,
  computeSuiteCommitment,
  makeStubProof,
  makeTestPerson,
  mintPerson,
} from "./helpers/testHelper.mjs";

const endorsementEventInterface = new hre.ethers.Interface([
  "event PersonVersionEndorsed(bytes32 indexed personHash, address indexed endorser, uint256 versionIndex, uint256 indexed tokenId, address recipient, uint256 recipientShare, address protocolRecipient, uint256 protocolShare, uint256 endorsementFee, uint256 timestamp)",
]);
const commitmentOf = (person) => computeProfileIdentityCommitment(hre.ethers, person);

function getEndorsementEventArgs(receipt, deepFamily) {
  const target = deepFamily.target.toLowerCase();
  for (const log of receipt.logs || []) {
    if ((log.address || "").toLowerCase() !== target) continue;
    try {
      const parsed = endorsementEventInterface.parseLog(log);
      if (parsed?.name === "PersonVersionEndorsed") return parsed.args;
    } catch (_) {}
  }
  throw new Error("PersonVersionEndorsed event not found");
}

async function mintPersonVersionNFT(
  deepFamily,
  signer,
  _personHash,
  proof,
  ps,
  versionIndex,
  tokenURI,
  coreInfo,
) {
  return deepFamily
    .connect(signer)
    .mintPersonVersionNFT(
      proof,
      ps,
      versionIndex,
      tokenURI,
      coreInfo,
      "0x",
      hre.ethers.keccak256("0x"),
    );
}

describe("Endorse Tests", function () {
  this.timeout(180_000);

  async function deployContracts() {
    const { deepFamily, deepFamilyReader, token } =
      await hre.networkHelpers.loadFixture(deployIntegratedFixture);
    const signers = await hre.ethers.getSigners();
    await setupStubVerifiers(hre.ethers, deepFamily);
    return { deepFamily, reader: deepFamilyReader, token, signers };
  }

  async function createBasicPerson() {
    const { deepFamily, reader, token, signers } = await deployContracts();
    const person = makeTestPerson("Basic Endorse Person");
    const commitment = commitmentOf(person);
    const personHash = await addPerson(hre.ethers, deepFamily, signers[0], commitment, {
      person,
      tag: "v1",
    });
    return { deepFamily, reader, token, signers, personHash, commitment, person };
  }

  async function createChildWithParents() {
    const { deepFamily, token, signers } = await deployContracts();
    const signer = signers[0];

    const fatherPerson = makeTestPerson("Endorse Father", { birthYear: 1970 });
    const motherPerson = makeTestPerson("Endorse Mother", { birthYear: 1972, gender: 2 });
    const childPerson = makeTestPerson("Endorse Child", { birthYear: 2000 });
    const fatherCommitment = commitmentOf(fatherPerson);
    const motherCommitment = commitmentOf(motherPerson);
    const childCommitment = commitmentOf(childPerson);

    await addPerson(hre.ethers, deepFamily, signer, fatherCommitment, {
      person: fatherPerson,
      tag: "father",
    });
    await addPerson(hre.ethers, deepFamily, signer, motherCommitment, {
      person: motherPerson,
      tag: "mother",
    });

    const personHash = await addPerson(hre.ethers, deepFamily, signer, childCommitment, {
      person: childPerson,
      fatherPerson,
      motherPerson,
      fatherIdentityCommitment: fatherCommitment,
      motherIdentityCommitment: motherCommitment,
      fatherVersionIndex: 1,
      motherVersionIndex: 1,
      tag: "child",
    });

    return { deepFamily, token, signers, personHash, childCommitment, childName: "Child Example" };
  }

  describe("updateEndorsementFee", () => {
    it("allows the owner to update the fee and emits the change", async () => {
      const { deepFamily } = await deployContracts();

      await expect(deepFamily.updateEndorsementFee(750))
        .to.emit(deepFamily, "EndorsementFeeUpdated")
        .withArgs(500, 750);
      expect(await deepFamily.protocolEndorsementFeeBps()).to.equal(750n);
    });

    it("rejects fee updates from non-owners", async () => {
      const { deepFamily, signers } = await deployContracts();

      await expect(deepFamily.connect(signers[1]).updateEndorsementFee(750))
        .to.be.revertedWithCustomError(deepFamily, "OwnableUnauthorizedAccount")
        .withArgs(signers[1].address);
    });

    it("rejects fees above the protocol maximum", async () => {
      const { deepFamily } = await deployContracts();
      const maximum = await deepFamily.PROTOCOL_FEE_BPS_MAX();

      await expect(deepFamily.updateEndorsementFee(maximum + 1n)).to.be.revertedWithCustomError(
        deepFamily,
        "ProtocolFeeTooHigh",
      );
    });
  });

  it("exposes a single endorsement entry that requires a fee quote", async () => {
    const { deepFamily } = await deployContracts();
    const signatures = deepFamily.interface.fragments
      .filter((fragment) => fragment.type === "function" && fragment.name.startsWith("endorseVersion"))
      .map((fragment) => fragment.format("sighash"));
    expect(signatures).to.deep.equal(["endorseVersion(bytes32,uint256,uint256,uint256)"]);
  });

  it("endorses version 1 at a zero fee and increments the count", async () => {
    const { deepFamily, signers, personHash } = await createBasicPerson();
    await deepFamily.connect(signers[0]).endorseVersion(personHash, 1, 0, 0);
    const endorsementCount = await deepFamily.versionEndorsementCount(personHash, 0);
    expect(endorsementCount).to.equal(1n);
  });

  it("rejects a zero quote when a fee is due without using the allowance", async () => {
    const { deepFamily, token, signers, personHash } = await createChildWithParents();
    const fee = await token.recentReward();
    expect(fee).to.be.gt(0n);
    await token.approve(deepFamily.target, fee);

    await expect(deepFamily.endorseVersion(personHash, 1, 0, 0))
      .to.be.revertedWithCustomError(deepFamily, "EndorsementFeeChanged")
      .withArgs(0n, fee);
    expect((await deepFamily.endorsementOf(personHash, signers[0].address)).versionIndex).to.equal(0n);
    expect(await deepFamily.versionEndorsementCount(personHash, 0)).to.equal(0n);
    expect(await token.allowance(signers[0].address, deepFamily.target)).to.equal(fee);
  });

  it("binds the accepted fee even when the reward halves before inclusion", async () => {
    const { deepFamily, token, signers, personHash } = await createChildWithParents();
    const [signer] = signers;
    const quotedFee = await token.recentReward();
    await token.approve(await deepFamily.getAddress(), quotedFee);
    const child = makeTestPerson("Second rewarded child");
    const father = makeTestPerson("Second father");
    const mother = makeTestPerson("Second mother");
    await addPerson(hre.ethers, deepFamily, signer, commitmentOf(child), {
      person: child,
      fatherPerson: father,
      motherPerson: mother,
      fatherIdentityCommitment: commitmentOf(father),
      motherIdentityCommitment: commitmentOf(mother),
    });
    const actualFee = await token.recentReward();
    expect(actualFee).to.equal(quotedFee / 2n);
    await expect(deepFamily.endorseVersion(personHash, 1, 0, quotedFee))
      .to.be.revertedWithCustomError(deepFamily, "EndorsementFeeChanged")
      .withArgs(quotedFee, actualFee);
    expect((await deepFamily.endorsementOf(personHash, signer.address)).versionIndex).to.equal(0n);
    expect(await token.allowance(signer.address, await deepFamily.getAddress())).to.equal(
      quotedFee,
    );
    const receipt = await (await deepFamily.endorseVersion(personHash, 1, 0, actualFee)).wait();
    expect(getEndorsementEventArgs(receipt, deepFamily).endorsementFee).to.equal(actualFee);
  });

  it("second endorsement of same version by the same account reverts", async () => {
    const { deepFamily, signers, personHash } = await createBasicPerson();
    await deepFamily.connect(signers[0]).endorseVersion(personHash, 1, 0, 0);
    await expect(
      deepFamily.connect(signers[0]).endorseVersion(personHash, 1, 0, 0),
    ).to.be.revertedWithCustomError(deepFamily, "AlreadyEndorsed");
    const endorsementCount = await deepFamily.versionEndorsementCount(personHash, 0);
    expect(endorsementCount).to.equal(1n);
  });

  it("transfers protocol share to contract owner when owner is set", async () => {
    const { deepFamily, token, signers, personHash } = await createChildWithParents();
    const [endorser, newOwner] = signers;
    const fee = await token.recentReward();
    expect(fee).to.be.gt(0n);

    await deepFamily.transferOwnership(newOwner.address);
    await token.connect(endorser).approve(deepFamily.target, fee);

    const ownerBalanceBefore = await token.balanceOf(newOwner.address);

    await expect(deepFamily.connect(endorser).endorseVersion(personHash, 1, 0, fee)).to.emit(
      deepFamily,
      "PersonVersionEndorsed",
    );

    const bps = await deepFamily.protocolEndorsementFeeBps();
    const protocolShare = (fee * bps) / 10_000n;

    const ownerBalanceAfter = await token.balanceOf(newOwner.address);
    expect(ownerBalanceAfter).to.equal(ownerBalanceBefore + protocolShare);
  });

  it("pays addedBy recipient when different from endorser", async () => {
    const { deepFamily, token, signers } = await deployContracts();
    const [endorser, addedBy, protocolOwner] = signers;

    await deepFamily.transferOwnership(protocolOwner.address);

    const fatherPerson = makeTestPerson("Payout Father", { birthYear: 1970 });
    const motherPerson = makeTestPerson("Payout Mother", { birthYear: 1972, gender: 2 });
    const childPerson = makeTestPerson("Payout Child", { birthYear: 2001 });
    const fatherCommitment = commitmentOf(fatherPerson);
    const motherCommitment = commitmentOf(motherPerson);
    const childCommitment = commitmentOf(childPerson);

    await addPerson(hre.ethers, deepFamily, endorser, fatherCommitment, {
      person: fatherPerson,
      tag: "father",
    });
    await addPerson(hre.ethers, deepFamily, endorser, motherCommitment, {
      person: motherPerson,
      tag: "mother",
    });
    await addPerson(hre.ethers, deepFamily, endorser, childCommitment, {
      person: childPerson,
      fatherPerson,
      motherPerson,
      fatherIdentityCommitment: fatherCommitment,
      motherIdentityCommitment: motherCommitment,
      fatherVersionIndex: 1,
      motherVersionIndex: 1,
      tag: "child",
    });

    const reward = await token.recentReward();
    expect(reward).to.be.gt(0n);

    const targetPerson = makeTestPerson("Payout Target");
    const targetCommitment = commitmentOf(targetPerson);
    const targetHash = await addPerson(hre.ethers, deepFamily, addedBy, targetCommitment, {
      person: targetPerson,
      tag: "target",
    });

    const fee = await token.recentReward();
    await token.connect(endorser).approve(deepFamily.target, fee);

    const addedByBalanceBefore = await token.balanceOf(addedBy.address);

    const tx = await deepFamily.connect(endorser).endorseVersion(targetHash, 1, 0, fee);
    const receipt = await tx.wait();
    const eventArgs = getEndorsementEventArgs(receipt, deepFamily);

    expect(eventArgs.recipient).to.equal(addedBy.address);
    const addedByBalanceAfter = await token.balanceOf(addedBy.address);
    expect(addedByBalanceAfter - addedByBalanceBefore).to.equal(BigInt(eventArgs.recipientShare));
  });

  it("burns protocol share when owner is zero address", async () => {
    const { deepFamily, token, signers, personHash } = await createChildWithParents();
    const [endorser] = signers;
    const fee = await token.recentReward();
    expect(fee).to.be.gt(0n);

    await token.connect(endorser).approve(deepFamily.target, fee);
    await deepFamily.renounceOwnership();
    const supplyBefore = await token.totalSupply();
    const bps = await deepFamily.protocolEndorsementFeeBps();
    const protocolShare = (fee * bps) / 10_000n;

    await expect(deepFamily.connect(endorser).endorseVersion(personHash, 1, 0, fee)).to.emit(
      deepFamily,
      "PersonVersionEndorsed",
    );

    const supplyAfter = await token.totalSupply();
    expect(supplyAfter).to.equal(supplyBefore - protocolShare);
  });

  it("pays the execution-time holder of the selected NFT while the Reader shows the latest mint", async () => {
    const { deepFamily, reader, token, signers } = await deployContracts();
    const [endorser, nftHolder, newHolder] = signers;

    const fatherPerson = makeTestPerson("Holder Father", { birthYear: 1970 });
    const motherPerson = makeTestPerson("Holder Mother", { birthYear: 1972, gender: 2 });
    const childPerson = makeTestPerson("Child For Holder", { birthYear: 1999 });
    const fC = commitmentOf(fatherPerson);
    const mC = commitmentOf(motherPerson);
    const cC = commitmentOf(childPerson);

    await addPerson(hre.ethers, deepFamily, endorser, fC, { person: fatherPerson, tag: "father" });
    await addPerson(hre.ethers, deepFamily, endorser, mC, { person: motherPerson, tag: "mother" });
    const personHash = await addPerson(hre.ethers, deepFamily, endorser, cC, {
      person: childPerson,
      fatherPerson,
      motherPerson,
      fatherIdentityCommitment: fC,
      motherIdentityCommitment: mC,
      fatherVersionIndex: 1,
      motherVersionIndex: 1,
      tag: "child",
    });

    const fee = await token.recentReward();
    expect(fee).to.be.gt(0n);

    await token.connect(endorser).transfer(nftHolder.address, fee);
    await token.connect(nftHolder).approve(deepFamily.target, fee);
    await deepFamily.connect(nftHolder).endorseVersion(personHash, 1, 0, fee);

    const FULLNAME = childPerson.fullName;
    const basicInfo = {
      identityCommitment: hre.ethers.zeroPadValue(hre.ethers.toBeHex(cC), 32),
      isBirthBC: false,
      birthYear: 1999,
      birthMonth: 0,
      birthDay: 0,
      gender: 1,
    };
    const dbVal = computeDisclosureBinding(hre.ethers, FULLNAME, basicInfo, 1);
    const nftHolderAddr = await nftHolder.getAddress();
    const proof = makeStubProof();
    const ps = {
      identityCommitment: BigInt(cC),
      disclosureBinding: dbVal,
      minter: BigInt(nftHolderAddr),
      suiteCommitment: computeSuiteCommitment(1),
    };
    const coreInfo = {
      basicInfo,
      supplementInfo: {
        fullName: FULLNAME,
        birthPlace: "",
        isDeathBC: false,
        deathYear: 0,
        deathMonth: 0,
        deathDay: 0,
        deathPlace: "",
        story: "",
      },
    };
    await mintPersonVersionNFT(
      deepFamily,
      nftHolder,
      personHash,
      proof,
      ps,
      1,
      "ipfs://child",
      coreInfo,
    );
    const selectedTokenId = (await deepFamily.versionTokenSummary(personHash, 1)).latestTokenId;
    await mintPersonVersionNFT(deepFamily, nftHolder, personHash, proof, ps, 1, "ipfs://another", coreInfo);
    const latestTokenId = (await deepFamily.versionTokenSummary(personHash, 1)).latestTokenId;
    expect(latestTokenId).to.be.gt(selectedTokenId);

    await deepFamily.connect(nftHolder).transferFrom(nftHolder.address, newHolder.address, selectedTokenId);
    const holderBalanceBefore = await token.balanceOf(newHolder.address);

    await expect(deepFamily.connect(endorser).endorseVersion(personHash, 1, selectedTokenId, fee))
      .to.be.revertedWithCustomError(token, "ERC20InsufficientAllowance");
    expect((await deepFamily.tokenRecord(selectedTokenId)).cumulativeEndorsementCount).to.equal(0n);
    expect((await deepFamily.endorsementOf(personHash, endorser.address)).versionIndex).to.equal(0n);

    await token.connect(endorser).approve(deepFamily.target, fee);

    const tx = await deepFamily.connect(endorser).endorseVersion(personHash, 1, selectedTokenId, fee);
    const receipt = await tx.wait();
    const eventArgs = getEndorsementEventArgs(receipt, deepFamily);

    expect(eventArgs.tokenId).to.equal(selectedTokenId);
    expect(eventArgs.recipient).to.equal(newHolder.address);
    const holderBalanceAfter = await token.balanceOf(newHolder.address);
    expect(holderBalanceAfter).to.equal(holderBalanceBefore + BigInt(eventArgs.recipientShare));
    expect(await deepFamily.endorsementOf(personHash, endorser.address)).to.deep.equal([1n, selectedTokenId]);
    expect(await reader.isVersionEndorsedByAny(personHash, 1, [endorser.address])).to.equal(true);
    expect((await deepFamily.tokenRecord(selectedTokenId)).cumulativeEndorsementCount).to.equal(1n);
    expect((await deepFamily.tokenRecord(latestTokenId)).cumulativeEndorsementCount).to.equal(0n);
    const firstMint = await deepFamily.versionTokenAt(personHash, 1, 0);
    expect(firstMint.tokenId).to.equal(selectedTokenId);
    expect(firstMint.tokenOwner).to.equal(newHolder.address);
    expect(firstMint.cumulativeEndorsementCount).to.equal(1n);
    const page = await reader.listUserEndorsements(endorser.address, 0, 10);
    expect(page.latestTokenIds).to.deep.equal([latestTokenId]);
    expect(page.endorsedTokenIds).to.deep.equal([selectedTokenId]);
    expect((await reader.getNFTDetails(selectedTokenId)).cumulativeEndorsementCount).to.equal(1n);
    const submissions = await reader.listVersionTokens(personHash, 1, 0, 10);
    expect(submissions.owners).to.deep.equal([newHolder.address, nftHolder.address]);
    expect(submissions.cumulativeEndorsementCounts).to.deep.equal([1n, 0n]);
    const stats = await reader.listVersionEndorsements(personHash, 0, 10);
    expect(stats.latestTokenIds).to.deep.equal([latestTokenId]);
    expect(stats.tokenCounts).to.deep.equal([2n]);
  });

  it("validates token membership and counts successful zero-fee endorsements cumulatively", async () => {
    const { deepFamily, reader, token, signers } = await deployContracts();
    const [contributor, endorser] = signers;
    const { personHash } = await mintPerson(hre.ethers, deepFamily, contributor, undefined, "Chosen NFT");
    const other = await mintPerson(hre.ethers, deepFamily, contributor, undefined, "Another NFT");
    const selected = (await deepFamily.versionTokenSummary(personHash, 1)).latestTokenId;
    const { latestTokenId: unrelated, tokenCount } = await deepFamily.versionTokenSummary(other.personHash, 1);
    expect(unrelated).to.be.gt(selected);
    expect(tokenCount).to.equal(1n);
    expect(await token.recentReward()).to.equal(0n);

    for (const invalid of [unrelated, 999n]) {
      await expect(deepFamily.connect(endorser).endorseVersion(personHash, 1, invalid, 0))
        .to.be.revertedWithCustomError(deepFamily, "InvalidEndorsementToken");
    }
    await deepFamily.connect(endorser).endorseVersion(personHash, 1, selected, 0);
    await expect(deepFamily.connect(endorser).endorseVersion(personHash, 1, 0, 0))
      .to.be.revertedWithCustomError(deepFamily, "AlreadyEndorsed");
    await expect(deepFamily.connect(endorser).cancelEndorsement(personHash, 1, 0))
      .to.be.revertedWithCustomError(deepFamily, "EndorsementTargetChanged");
    expect((await deepFamily.endorsementOf(personHash, endorser.address)).tokenId).to.equal(selected);
    await deepFamily.connect(endorser).cancelEndorsement(personHash, 1, selected);
    expect(await deepFamily.endorsementOf(personHash, endorser.address)).to.deep.equal([0n, 0n]);
    expect((await deepFamily.tokenRecord(selected)).cumulativeEndorsementCount).to.equal(1n);
    await deepFamily.connect(endorser).endorseVersion(personHash, 1, selected, 0);
    expect((await deepFamily.tokenRecord(selected)).cumulativeEndorsementCount).to.equal(2n);
    expect((await reader.getVersionDetails(personHash, 1)).version.endorsementCount).to.equal(2n);
  });

  it("reverts when allowance is insufficient", async () => {
    const { deepFamily, token, signers, personHash } = await createChildWithParents();
    const [endorser] = signers;
    const fee = await token.recentReward();
    expect(fee).to.be.gt(0n);

    await token.connect(endorser).approve(deepFamily.target, fee - 1n);
    await expect(
      deepFamily.connect(endorser).endorseVersion(personHash, 1, 0, fee),
    ).to.be.revertedWithCustomError(token, "ERC20InsufficientAllowance");
  });

  it("updates endorsement counts when switching versions", async () => {
    const { deepFamily, signers, commitment, personHash, person } = await createBasicPerson();
    await addPerson(hre.ethers, deepFamily, signers[0], commitment, {
      person,
      fatherPerson: makeTestPerson("Father for Second Version", { birthYear: 1970 }),
    });

    const [endorser] = signers;
    await deepFamily.connect(endorser).endorseVersion(personHash, 1, 0, 0);
    let firstVersionCount = await deepFamily.versionEndorsementCount(personHash, 0);
    let secondVersionCount = await deepFamily.versionEndorsementCount(personHash, 1);
    expect(firstVersionCount).to.equal(1n);
    expect(secondVersionCount).to.equal(0n);

    await deepFamily.connect(endorser).endorseVersion(personHash, 2, 0, 0);
    await expect(deepFamily.connect(endorser).cancelEndorsement(personHash, 1, 0))
      .to.be.revertedWithCustomError(deepFamily, "EndorsementTargetChanged");
    expect((await deepFamily.endorsementOf(personHash, endorser.address)).versionIndex).to.equal(2n);
    firstVersionCount = await deepFamily.versionEndorsementCount(personHash, 0);
    secondVersionCount = await deepFamily.versionEndorsementCount(personHash, 1);
    expect(firstVersionCount).to.equal(0n);
    expect(secondVersionCount).to.equal(1n);
  });

  describe("listUserEndorsements", () => {
    it("returns empty list when user has no endorsements", async () => {
      const { reader, signers } = await deployContracts();
      const result = await reader.listUserEndorsements(signers[0].address, 0, 10);
      expect(result.personHashes).to.have.lengthOf(0);
      expect(result.totalCount).to.equal(0n);
    });

    it("returns single endorsement after user endorses one person", async () => {
      const { deepFamily, reader, personHash } = await createBasicPerson();
      const [endorser] = await hre.ethers.getSigners();
      await deepFamily.connect(endorser).endorseVersion(personHash, 1, 0, 0);

      const result = await reader.listUserEndorsements(endorser.address, 0, 10);
      expect(result.personHashes).to.have.lengthOf(1);
      expect(result.personHashes[0]).to.equal(personHash);
      expect(result.versionIndices[0]).to.equal(1n);
      expect(result.totalCount).to.equal(1n);
    });

    it("returns multiple endorsements", async () => {
      const { deepFamily, reader, signers } = await deployContracts();
      const [endorser] = signers;
      const hashes = [];
      for (let i = 0; i < 3; i++) {
        const person = makeTestPerson(`Endorse List ${i}`);
        const h = await addPerson(hre.ethers, deepFamily, endorser, null, { person, tag: `v${i}` });
        hashes.push(h);
        await deepFamily.connect(endorser).endorseVersion(h, 1, 0, 0);
      }
      const result = await reader.listUserEndorsements(endorser.address, 0, 10);
      expect(result.personHashes).to.have.lengthOf(3);
      expect(result.totalCount).to.equal(3n);
    });

    it("supports pagination correctly", async () => {
      const { deepFamily, reader, signers } = await deployContracts();
      const [endorser] = signers;
      const persons = [];
      for (let i = 0; i < 5; i++) {
        const person = makeTestPerson(`Endorse Page ${i}`);
        const h = await addPerson(hre.ethers, deepFamily, endorser, null, { person, tag: `v${i}` });
        persons.push(h);
        await deepFamily.connect(endorser).endorseVersion(h, 1, 0, 0);
      }

      let result = await reader.listUserEndorsements(endorser.address, 0, 2);
      expect(result.personHashes).to.have.lengthOf(2);
      expect(result.hasMore).to.be.true;
      expect(result.nextOffset).to.equal(2n);

      result = await reader.listUserEndorsements(endorser.address, 4, 2);
      expect(result.personHashes).to.have.lengthOf(1);
      expect(result.hasMore).to.be.false;
    });
  });

  describe("cancelEndorsement", () => {
    it("reverts when trying to cancel non-existent endorsement", async () => {
      const { deepFamily, reader, personHash } = await createBasicPerson();
      await expect(deepFamily.cancelEndorsement(personHash, 1, 0)).to.be.revertedWithCustomError(
        deepFamily,
        "NotEndorsed",
      );
    });

    it("successfully cancels endorsement and decrements count", async () => {
      const { deepFamily, reader, personHash } = await createBasicPerson();
      const [endorser] = await hre.ethers.getSigners();
      await deepFamily.connect(endorser).endorseVersion(personHash, 1, 0, 0);

      await expect(deepFamily.connect(endorser).cancelEndorsement(personHash, 1, 0)).to.emit(
        deepFamily,
        "EndorsementCancelled",
      );

      const count = await deepFamily.versionEndorsementCount(personHash, 0);
      expect(count).to.equal(0n);
      const endorsedVersion = (await deepFamily.endorsementOf(personHash, endorser.address)).versionIndex;
      expect(endorsedVersion).to.equal(0n);
    });

    it("removes person from user endorsed list", async () => {
      const { deepFamily, reader, personHash } = await createBasicPerson();
      const [endorser] = await hre.ethers.getSigners();
      await deepFamily.connect(endorser).endorseVersion(personHash, 1, 0, 0);

      let result = await reader.listUserEndorsements(endorser.address, 0, 10);
      expect(result.personHashes).to.have.lengthOf(1);

      await deepFamily.connect(endorser).cancelEndorsement(personHash, 1, 0);

      result = await reader.listUserEndorsements(endorser.address, 0, 10);
      expect(result.personHashes).to.have.lengthOf(0);
    });

    it("allows re-endorsing after cancellation", async () => {
      const { deepFamily, personHash } = await createBasicPerson();
      const [endorser] = await hre.ethers.getSigners();

      await deepFamily.connect(endorser).endorseVersion(personHash, 1, 0, 0);
      await deepFamily.connect(endorser).cancelEndorsement(personHash, 1, 0);
      await deepFamily.connect(endorser).endorseVersion(personHash, 1, 0, 0);

      const endorsedVersion = (await deepFamily.endorsementOf(personHash, endorser.address)).versionIndex;
      expect(endorsedVersion).to.equal(1n);
    });

    it("correctly handles swap-and-pop when cancelling from middle of list", async () => {
      const { deepFamily, reader, signers } = await deployContracts();
      const [endorser] = signers;
      const hashes = [];
      for (let i = 0; i < 3; i++) {
        const person = makeTestPerson(`Cancel List ${i}`);
        const h = await addPerson(hre.ethers, deepFamily, endorser, null, { person, tag: `v${i}` });
        hashes.push(h);
        await deepFamily.connect(endorser).endorseVersion(h, 1, 0, 0);
      }

      await deepFamily.connect(endorser).cancelEndorsement(hashes[1], 1, 0);

      const result = await reader.listUserEndorsements(endorser.address, 0, 10);
      expect(result.personHashes).to.have.lengthOf(2);
      expect(result.personHashes).to.include(hashes[0]);
      expect(result.personHashes).to.include(hashes[2]);
      expect(result.personHashes).to.not.include(hashes[1]);
      await deepFamily.connect(endorser).cancelEndorsement(hashes[2], 1, 0);
      expect((await reader.listUserEndorsements(endorser.address, 0, 10)).personHashes)
        .to.deep.equal([hashes[0]]);
    });
  });
});
