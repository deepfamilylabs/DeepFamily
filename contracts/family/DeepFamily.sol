// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import "@openzeppelin/contracts-upgradeable/token/ERC721/extensions/ERC721EnumerableUpgradeable.sol";
import "@openzeppelin/contracts-upgradeable/access/OwnableUpgradeable.sol";
import "@openzeppelin/contracts-upgradeable/proxy/utils/Initializable.sol";
import "@openzeppelin/contracts-upgradeable/proxy/utils/UUPSUpgradeable.sol";
import "poseidon-solidity/PoseidonT5.sol";
import {IDeepFamilyArchive} from "../interfaces/IDeepFamilyArchive.sol";
import {IDeepFamilyLineageIndex} from "../interfaces/IDeepFamilyLineageIndex.sol";
import {ERC165Checker} from "@openzeppelin/contracts/utils/introspection/ERC165Checker.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";
import {IProofVerifierAdapter} from "../interfaces/IProofVerifierAdapter.sol";
import {AdultAgeGate} from "./AdultAgeGate.sol";
import {ProofConstants} from "../libraries/ProofConstants.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";

interface IDeepFamilyToken {
  function mint(address to) external returns (uint256 reward);
  function recentReward() external view returns (uint256);
  function transferFrom(address from, address to, uint256 amount) external returns (bool);
  function burnFrom(address account, uint256 amount) external;
}

contract DeepFamily is
  Initializable,
  ERC721EnumerableUpgradeable,
  OwnableUpgradeable,
  ReentrancyGuardTransient,
  UUPSUpgradeable
{
  using SafeCast for uint256;

  error InvalidPersonHash();
  error InvalidFatherVersionIndex();
  error InvalidMotherVersionIndex();
  error InvalidVersionIndex();
  error InvalidFullName();
  error InvalidBirthPlace();
  error InvalidDeathPlace();
  error InvalidDeathMonth();
  error InvalidDeathDay();
  error InvalidBirthMonth();
  error InvalidBirthDay();
  error InvalidBirthYear();
  error InvalidTokenURI();
  error InvalidZKProof();
  error InvalidVerifierAddress();
  error InvalidCircuitId();
  error VerifierRouteAlreadySet();
  error VerifierRouteNotSet();
  error UnsupportedProofEncoding();
  error MalformedProofData();

  error DuplicateVersion();
  error MustEndorseVersionFirst();
  error BasicInfoMismatch();
  error CallerMismatch();
  error InvalidParentHash();
  error MustBeAdult();
  error InvalidArchive();
  error ArchiveAlreadySet();
  error ArchiveNotSet();
  error InvalidLineageIndex();
  error LineageIndexAlreadySet();
  error LineageIndexNotSet();
  error InvalidIdentitySuite();

  error TokenContractNotSet();
  error EndorsementFeeTransferFailed();
  error EndorsementFeeChanged(uint256 expectedFee, uint256 currentFee);
  error ProtocolFeeTooHigh();
  error AlreadyEndorsed();
  error NotEndorsed();
  error EndorsementTargetChanged();
  error InvalidEndorsementToken();
  error InvalidPinnedToken();
  error InvalidTrustedEndorser();
  error TrustedEndorserAlreadyAdded();
  error TrustedEndorserNotFound();
  error MustBeTrustedEndorserManager();
  error DirectNativeCurrencyNotAccepted();
  error MustBeNFTHolder();

  struct PersonBasicInfo {
    bytes32 identityCommitment;
    bool isBirthBC;
    uint16 birthYear;
    uint8 birthMonth;
    uint8 birthDay;
    uint8 gender;
  }

  struct PersonVersion {
    bytes32 personHash;
    bytes32 fatherHash;
    bytes32 motherHash;
    uint64 versionIndex;
    uint64 fatherVersionIndex;
    uint64 motherVersionIndex;
    uint64 endorsementCount;
    address addedBy;
    uint96 timestamp;
  }

  struct TokenRecord {
    bytes32 personHash;
    uint64 versionIndex;
    uint192 cumulativeEndorsementCount;
  }

  struct Endorsement {
    uint64 versionIndex;
    uint64 tokenId;
    uint64 listPosition; // One-based position in userEndorsedPersons.
  }

  struct PersonSupplementInfo {
    string fullName;
    string birthPlace;
    bool isDeathBC;
    uint16 deathYear;
    uint8 deathMonth;
    uint8 deathDay;
    string deathPlace;
  }

  struct PersonCoreInfo {
    PersonBasicInfo basicInfo;
    PersonSupplementInfo supplementInfo;
  }

  enum ProofPurpose {
    PersonRelation,
    DisclosureBinding
  }

  struct ProofEnvelope {
    uint32 circuitId;
    uint8 proofEncodingId;
    bytes proofData;
  }

  struct PersonProofPublicSignals {
    uint256 identityCommitment;
    uint256 fatherIdentityCommitment;
    uint256 motherIdentityCommitment;
    uint256 submitterAndSelfSuiteId;
  }

  struct DisclosureBindingPublicSignals {
    uint256 identityCommitment;
    uint256 disclosureBinding;
    uint256 minter;
    uint256 suiteCommitment;
  }

  struct ChildRef {
    bytes32 childHash;
    uint256 childVersionIndex;
  }

  mapping(bytes32 => PersonVersion[]) private personVersions;
  uint256 public totalPersonsCount;
  mapping(bytes32 => mapping(bytes32 => bool)) public versionExists;
  mapping(bytes32 personHash => mapping(address endorser => Endorsement)) private _endorsements;

  uint256 public tokenCounter;
  mapping(uint256 tokenId => TokenRecord) private _tokens;
  mapping(uint256 => PersonCoreInfo) public nftCoreInfo;
  mapping(uint256 => string) private _tokenURIs;
  mapping(uint256 => string[]) public tokenURIHistory;
  mapping(bytes32 personHash => mapping(uint256 versionIndex => uint256[])) private _versionTokens;

  uint256 public protocolEndorsementFeeBps;
  mapping(bytes32 => mapping(uint256 => ChildRef[])) public childrenOf;
  mapping(address => bytes32[]) private userEndorsedPersons;

  uint256 public constant MAX_LONG_TEXT_LENGTH = 256;
  uint256 public constant PROTOCOL_FEE_BPS_MAX = 2000;
  uint256 public constant FEE_BPS_DENOMINATOR = 10_000;
  uint256 private constant DOMAIN_DISCLOSURE = 1003;
  string private constant DOMAIN_NAME_PREHASH = "deepfamily:name-prehash:v1";
  bytes32 internal constant VERSION_HASH_DOMAIN = keccak256("DeepFamily:VersionHash:v1");

  address public DEEP_FAMILY_TOKEN_CONTRACT;
  address public archive;
  mapping(uint8 purpose => mapping(uint32 circuitId => address adapter)) public verifierRegistry;
  mapping(bytes32 => mapping(uint256 => mapping(address => bool))) public trustedEndorserOf;
  mapping(bytes32 => mapping(uint256 => address[])) private trustedEndorsers;
  mapping(bytes32 => mapping(uint256 => mapping(address => uint256))) private trustedEndorserIndex;
  mapping(bytes32 => bool) public rewardClaimedByPerson;
  address public lineageIndex;

  /// @notice A viewer's display preference for this version. Zero follows the latest mint.
  mapping(bytes32 personHash => mapping(uint256 versionIndex => mapping(address account => uint256 tokenId)))
    public pinnedTokenIdOf;

  // Append new proxy storage here. Existing slots must stay in place.

  event PersonVersionAdded(
    bytes32 indexed personHash,
    uint256 indexed versionIndex,
    address indexed addedBy,
    uint256 timestamp,
    bytes32 fatherHash,
    uint256 fatherVersionIndex,
    bytes32 motherHash,
    uint256 motherVersionIndex
  );

  event PersonVersionEndorsed(
    bytes32 indexed personHash,
    address indexed endorser,
    uint256 versionIndex,
    uint256 indexed tokenId,
    address recipient,
    uint256 recipientShare,
    address protocolRecipient,
    uint256 protocolShare,
    uint256 endorsementFee,
    uint256 timestamp
  );

  event EndorsementCancelled(
    bytes32 indexed personHash,
    address indexed user,
    uint256 versionIndex,
    uint256 timestamp
  );

  event PinnedTokenChanged(
    bytes32 indexed personHash,
    uint256 indexed versionIndex,
    address indexed account,
    uint256 tokenId
  );

  event PersonHashZKVerified(bytes32 indexed personHash, address indexed prover);

  event PersonNFTMinted(
    bytes32 indexed personHash,
    uint256 indexed tokenId,
    address indexed owner,
    uint256 versionIndex,
    string tokenURI,
    uint256 timestamp
  );

  event TokenURIUpdated(
    uint256 indexed tokenId,
    address indexed owner,
    string oldURI,
    string newURI
  );

  event TokenRewardDistributed(
    address indexed miner,
    bytes32 indexed personHash,
    uint256 indexed versionIndex,
    uint256 reward
  );

  event EndorsementFeeUpdated(uint256 previousBps, uint256 newBps);

  event CircuitVerifierSet(
    uint8 indexed purpose,
    uint32 indexed circuitId,
    address indexed adapter
  );
  event ArchiveSet(address indexed archive);
  event LineageIndexSet(address indexed lineageIndex);

  event TrustedEndorserAdded(
    bytes32 indexed personHash,
    uint256 indexed versionIndex,
    address indexed account
  );

  event TrustedEndorserRemoved(
    bytes32 indexed personHash,
    uint256 indexed versionIndex,
    address indexed account
  );

  modifier validPersonAndVersion(bytes32 personHash, uint256 versionIndex) {
    if (personHash == bytes32(0)) revert InvalidPersonHash();
    if (versionIndex == 0 || versionIndex > personVersions[personHash].length) {
      revert InvalidVersionIndex();
    }
    _;
  }

  function _getVerifier(uint32 circuitId, ProofPurpose purpose) internal view returns (address) {
    if (circuitId == 0) revert InvalidCircuitId();
    address verifier = verifierRegistry[uint8(purpose)][circuitId];
    if (verifier == address(0)) revert VerifierRouteNotSet();
    return verifier;
  }

  /// @dev Zero denotes an absent parent.
  function _wrapIdentityCommitmentAsPersonHash(
    uint256 identityCommitment
  ) internal pure returns (bytes32) {
    if (identityCommitment == 0) return bytes32(0);
    return keccak256(abi.encodePacked(bytes32(identityCommitment)));
  }

  function _packBirthGenderField(
    PersonBasicInfo calldata basicInfo
  ) internal pure returns (uint256) {
    return
      (uint256(basicInfo.birthYear) << 25) |
      (uint256(basicInfo.birthMonth) << 17) |
      (uint256(basicInfo.birthDay) << 9) |
      (uint256(basicInfo.gender) << 1) |
      (basicInfo.isBirthBC ? 1 : 0);
  }

  function _computeNameField(string memory fullName) internal pure returns (uint256) {
    uint256 fieldModulus = 21888242871839275222246405745257275088548364400416034343698204186575808495617;
    bytes32 namePrehash = keccak256(abi.encodePacked(DOMAIN_NAME_PREHASH, bytes(fullName)));
    return uint256(namePrehash) % fieldModulus;
  }

  function _computeDisclosureBinding(
    string memory fullName,
    PersonBasicInfo calldata basicInfo,
    uint256 suiteCommitment
  ) internal pure returns (bytes32) {
    uint256[4] memory inputs;
    inputs[0] = DOMAIN_DISCLOSURE;
    inputs[1] = _computeNameField(fullName);
    inputs[2] = _packBirthGenderField(basicInfo);
    inputs[3] = suiteCommitment;

    uint256 disclosurePoseidon = PoseidonT5.hash(inputs);
    return bytes32(disclosurePoseidon);
  }

  function _validateMintInput(
    bytes32 personHash,
    uint256 versionIndex,
    string calldata _tokenURI,
    PersonCoreInfo calldata coreInfo
  ) internal view {
    if (_endorsements[personHash][msg.sender].versionIndex != versionIndex) {
      revert MustEndorseVersionFirst();
    }

    if (bytes(_tokenURI).length > MAX_LONG_TEXT_LENGTH) revert InvalidTokenURI();
    if (bytes(coreInfo.supplementInfo.fullName).length == 0) revert InvalidFullName();
    if (bytes(coreInfo.supplementInfo.fullName).length > MAX_LONG_TEXT_LENGTH) {
      revert InvalidFullName();
    }
    if (bytes(coreInfo.supplementInfo.birthPlace).length > MAX_LONG_TEXT_LENGTH) {
      revert InvalidBirthPlace();
    }
    if (bytes(coreInfo.supplementInfo.deathPlace).length > MAX_LONG_TEXT_LENGTH) {
      revert InvalidDeathPlace();
    }
    if (coreInfo.basicInfo.birthMonth > 12) revert InvalidBirthMonth();
    if (coreInfo.basicInfo.birthDay > 31) revert InvalidBirthDay();
    if (coreInfo.supplementInfo.deathMonth > 12) revert InvalidDeathMonth();
    if (coreInfo.supplementInfo.deathDay > 31) revert InvalidDeathDay();
  }

  function _verifyMintProof(
    ProofEnvelope calldata proof,
    DisclosureBindingPublicSignals calldata publicSignals
  ) internal view {
    address adapter = _getVerifier(proof.circuitId, ProofPurpose.DisclosureBinding);
    uint256[] memory ps = new uint256[](ProofConstants.DISCLOSURE_BINDING_PUBLIC_SIGNALS_LEN);
    ps[0] = publicSignals.identityCommitment;
    ps[1] = publicSignals.disclosureBinding;
    ps[2] = publicSignals.minter;
    ps[3] = publicSignals.suiteCommitment;

    if (
      !IProofVerifierAdapter(adapter).verifyProof(
        uint8(ProofPurpose.DisclosureBinding),
        proof.proofEncodingId,
        proof.proofData,
        ps
      )
    ) {
      revert InvalidZKProof();
    }
  }

  // The full name must match the proof byte for byte. Unicode normalization happens off-chain.
  function _validateMintBindings(
    DisclosureBindingPublicSignals calldata publicSignals,
    PersonCoreInfo calldata coreInfo
  ) internal pure {
    if (bytes32(publicSignals.identityCommitment) != coreInfo.basicInfo.identityCommitment) {
      revert BasicInfoMismatch();
    }

    bytes32 computedDisclosureBinding = _computeDisclosureBinding(
      coreInfo.supplementInfo.fullName,
      coreInfo.basicInfo,
      publicSignals.suiteCommitment
    );
    if (bytes32(publicSignals.disclosureBinding) != computedDisclosureBinding) {
      revert BasicInfoMismatch();
    }
  }

  function _mintInternal(
    bytes32 personHash,
    uint256 versionIndex,
    string calldata _tokenURI,
    PersonCoreInfo calldata coreInfo,
    bytes calldata storyPayload,
    bytes32 expectedStoryPayloadHash
  ) internal returns (uint256 newTokenId) {
    // Every minted token must fit in an endorsement record.
    newTokenId = (tokenCounter + 1).toUint64();
    tokenCounter = newTokenId;

    _tokens[newTokenId] = TokenRecord(personHash, versionIndex.toUint64(), 0);
    _versionTokens[personHash][versionIndex].push(newTokenId);
    nftCoreInfo[newTokenId] = coreInfo;
    _tokenURIs[newTokenId] = _tokenURI;

    if (archive == address(0)) revert ArchiveNotSet();
    IDeepFamilyArchive(archive).initializeStory(
      newTokenId,
      msg.sender,
      storyPayload,
      expectedStoryPayloadHash
    );
    _safeMint(msg.sender, newTokenId);
  }

  /// @custom:oz-upgrades-unsafe-allow constructor
  constructor() {
    _disableInitializers();
  }

  /// @param initialOwner Controls proxy upgrades and protocol configuration.
  function initialize(address _deepFamilyTokenContract, address initialOwner) public initializer {
    if (_deepFamilyTokenContract == address(0) || _deepFamilyTokenContract.code.length == 0)
      revert TokenContractNotSet();

    __ERC721_init("DeepFamily", "Family");
    __ERC721Enumerable_init();
    __Ownable_init(initialOwner);

    DEEP_FAMILY_TOKEN_CONTRACT = _deepFamilyTokenContract;
    protocolEndorsementFeeBps = 500;
  }

  // solhint-disable-next-line no-empty-blocks
  function _authorizeUpgrade(address newImplementation) internal override onlyOwner {}

  /// @notice Verifier routes cannot be replaced or cleared once registered.
  function setCircuitVerifier(
    ProofPurpose purpose,
    uint32 circuitId,
    address adapter
  ) external onlyOwner {
    if (circuitId == 0) revert InvalidCircuitId();
    if (adapter == address(0) || adapter.code.length == 0) revert InvalidVerifierAddress();
    if (verifierRegistry[uint8(purpose)][circuitId] != address(0)) {
      revert VerifierRouteAlreadySet();
    }
    _requireVerifierPurpose(adapter, purpose);
    verifierRegistry[uint8(purpose)][circuitId] = adapter;
    emit CircuitVerifierSet(uint8(purpose), circuitId, adapter);
  }

  function _requireVerifierPurpose(address adapter, ProofPurpose purpose) private view {
    try IProofVerifierAdapter(adapter).supportsPurpose(uint8(purpose)) returns (bool supported) {
      if (!supported) revert InvalidVerifierAddress();
    } catch {
      revert InvalidVerifierAddress();
    }
  }

  /// @notice The story archive can only be set once.
  function setArchive(address candidate) external onlyProxy onlyOwner {
    if (archive != address(0)) revert ArchiveAlreadySet();
    if (candidate == address(0) || candidate.code.length == 0) revert InvalidArchive();
    if (!ERC165Checker.supportsInterface(candidate, type(IDeepFamilyArchive).interfaceId)) {
      revert InvalidArchive();
    }
    IDeepFamilyArchive target = IDeepFamilyArchive(candidate);
    try target.DEEP_FAMILY() returns (address bound) {
      if (bound != address(this)) revert InvalidArchive();
    } catch {
      revert InvalidArchive();
    }
    try target.archiveKind() returns (bytes32 kind) {
      if (kind != keccak256("deepfamily.archive.v1")) revert InvalidArchive();
    } catch {
      revert InvalidArchive();
    }
    archive = candidate;
    emit ArchiveSet(candidate);
  }

  /// @notice The lineage index can only be set once.
  function setLineageIndex(address candidate) external onlyProxy onlyOwner {
    if (lineageIndex != address(0)) revert LineageIndexAlreadySet();
    if (candidate == address(0) || candidate.code.length == 0) revert InvalidLineageIndex();
    if (!ERC165Checker.supportsInterface(candidate, type(IDeepFamilyLineageIndex).interfaceId)) {
      revert InvalidLineageIndex();
    }
    IDeepFamilyLineageIndex target = IDeepFamilyLineageIndex(candidate);
    try target.DEEP_FAMILY() returns (address bound) {
      if (bound != address(this)) revert InvalidLineageIndex();
    } catch {
      revert InvalidLineageIndex();
    }
    try target.indexKind() returns (bytes32 kind) {
      if (kind != keccak256("deepfamily.lineage-index.v1")) revert InvalidLineageIndex();
    } catch {
      revert InvalidLineageIndex();
    }
    lineageIndex = candidate;
    emit LineageIndexSet(candidate);
  }

  function _lineage() internal view returns (IDeepFamilyLineageIndex) {
    address index = lineageIndex;
    if (index == address(0)) revert LineageIndexNotSet();
    return IDeepFamilyLineageIndex(index);
  }

  function _requireTrustedEndorserManager(bytes32 personHash, uint256 versionIndex) internal view {
    if (personVersions[personHash][versionIndex - 1].addedBy != msg.sender) {
      revert MustBeTrustedEndorserManager();
    }
  }

  function _addTrustedEndorserInternal(
    bytes32 personHash,
    uint256 versionIndex,
    address account
  ) internal {
    if (account == address(0)) revert InvalidTrustedEndorser();
    if (trustedEndorserOf[personHash][versionIndex][account]) {
      revert TrustedEndorserAlreadyAdded();
    }

    trustedEndorserOf[personHash][versionIndex][account] = true;
    trustedEndorserIndex[personHash][versionIndex][account] =
      trustedEndorsers[personHash][versionIndex].length +
      1;
    trustedEndorsers[personHash][versionIndex].push(account);
    _lineage().onTrustedEndorserSet(personHash, versionIndex, account, true);

    emit TrustedEndorserAdded(personHash, versionIndex, account);
  }

  function _addPersonInternal(
    bytes32 personHash,
    bytes32 fatherHash,
    bytes32 motherHash,
    uint256 fatherVersionIndex,
    uint256 motherVersionIndex,
    PersonProofPublicSignals calldata publicSignals,
    uint32 identitySuiteId
  ) internal {
    if (personHash == bytes32(0)) revert InvalidPersonHash();
    if (fatherHash == personHash || motherHash == personHash) revert InvalidParentHash();
    if (fatherHash != bytes32(0) && fatherHash == motherHash) revert InvalidParentHash();
    if (fatherVersionIndex > personVersions[fatherHash].length) revert InvalidFatherVersionIndex();
    if (motherVersionIndex > personVersions[motherHash].length) revert InvalidMotherVersionIndex();
    bytes32 versionHash = keccak256(
      abi.encode(
        VERSION_HASH_DOMAIN,
        personHash,
        fatherHash,
        fatherVersionIndex,
        motherHash,
        motherVersionIndex
      )
    );
    if (versionExists[personHash][versionHash]) revert DuplicateVersion();
    versionExists[personHash][versionHash] = true;

    uint64 versionIndex = (personVersions[personHash].length + 1).toUint64();
    personVersions[personHash].push(
      PersonVersion({
        personHash: personHash,
        fatherHash: fatherHash,
        motherHash: motherHash,
        versionIndex: versionIndex,
        fatherVersionIndex: fatherVersionIndex.toUint64(),
        motherVersionIndex: motherVersionIndex.toUint64(),
        endorsementCount: 0,
        addedBy: msg.sender,
        timestamp: block.timestamp.toUint96()
      })
    );

    _lineage().onVersionAdded(
      personHash,
      versionIndex,
      publicSignals.identityCommitment,
      publicSignals.fatherIdentityCommitment,
      publicSignals.motherIdentityCommitment,
      identitySuiteId
    );

    _addTrustedEndorserInternal(personHash, versionIndex, msg.sender);
    if (fatherHash != bytes32(0)) {
      childrenOf[fatherHash][fatherVersionIndex].push(
        ChildRef({childHash: personHash, childVersionIndex: versionIndex})
      );
    }
    if (motherHash != bytes32(0)) {
      childrenOf[motherHash][motherVersionIndex].push(
        ChildRef({childHash: personHash, childVersionIndex: versionIndex})
      );
    }
    if (versionIndex == 1) {
      totalPersonsCount++;
    }
    emit PersonVersionAdded(
      personHash,
      versionIndex,
      msg.sender,
      block.timestamp,
      fatherHash,
      fatherVersionIndex,
      motherHash,
      motherVersionIndex
    );
    // Parent hashes qualify even if the parents have no on-chain versions yet.
    if (
      !rewardClaimedByPerson[personHash] && fatherHash != bytes32(0) && motherHash != bytes32(0)
    ) {
      rewardClaimedByPerson[personHash] = true;
      uint256 reward = IDeepFamilyToken(DEEP_FAMILY_TOKEN_CONTRACT).mint(msg.sender);
      if (reward > 0) {
        emit TokenRewardDistributed(msg.sender, personHash, versionIndex, reward);
      }
    }
  }

  function addPersonVersion(
    ProofEnvelope calldata proof,
    PersonProofPublicSignals calldata publicSignals,
    uint256 fatherVersionIndex,
    uint256 motherVersionIndex
  ) external nonReentrant {
    if (lineageIndex == address(0)) revert LineageIndexNotSet();
    uint256 packed = publicSignals.submitterAndSelfSuiteId;
    if (address(uint160(packed)) != msg.sender) revert CallerMismatch();
    uint32 identitySuiteId = uint32(packed >> 160);
    if (identitySuiteId == 0 || packed >> 192 != 0) revert InvalidIdentitySuite();

    address adapter = _getVerifier(proof.circuitId, ProofPurpose.PersonRelation);
    uint256[] memory ps = new uint256[](ProofConstants.PERSON_RELATION_PUBLIC_SIGNALS_LEN);
    ps[0] = publicSignals.identityCommitment;
    ps[1] = publicSignals.fatherIdentityCommitment;
    ps[2] = publicSignals.motherIdentityCommitment;
    ps[3] = publicSignals.submitterAndSelfSuiteId;

    if (
      !IProofVerifierAdapter(adapter).verifyProof(
        uint8(ProofPurpose.PersonRelation),
        proof.proofEncodingId,
        proof.proofData,
        ps
      )
    ) {
      revert InvalidZKProof();
    }

    bytes32 personHash_ = _wrapIdentityCommitmentAsPersonHash(publicSignals.identityCommitment);
    bytes32 fatherHash_ = _wrapIdentityCommitmentAsPersonHash(
      publicSignals.fatherIdentityCommitment
    );
    bytes32 motherHash_ = _wrapIdentityCommitmentAsPersonHash(
      publicSignals.motherIdentityCommitment
    );
    if (
      (fatherHash_ == bytes32(0) && fatherVersionIndex != 0) ||
      (motherHash_ == bytes32(0) && motherVersionIndex != 0)
    ) revert InvalidParentHash();

    emit PersonHashZKVerified(personHash_, msg.sender);

    _addPersonInternal(
      personHash_,
      fatherHash_,
      motherHash_,
      fatherVersionIndex,
      motherVersionIndex,
      publicSignals,
      identitySuiteId
    );
  }

  /// @notice The fee must match the signed quote, including zero.
  function endorseVersion(
    bytes32 personHash,
    uint256 versionIndex,
    uint256 tokenId,
    uint256 expectedFee
  ) external nonReentrant validPersonAndVersion(personHash, versionIndex) {
    Endorsement storage previous = _endorsements[personHash][msg.sender];
    if (previous.versionIndex == versionIndex) revert AlreadyEndorsed();
    TokenRecord storage selected = _tokens[tokenId];
    if (
      tokenId != 0 && (selected.personHash != personHash || selected.versionIndex != versionIndex)
    ) {
      revert InvalidEndorsementToken();
    }

    IDeepFamilyToken tokenContract = IDeepFamilyToken(DEEP_FAMILY_TOKEN_CONTRACT);
    uint256 fee = tokenContract.recentReward();
    if (fee != expectedFee) revert EndorsementFeeChanged(expectedFee, fee);

    PersonVersion[] storage versions = personVersions[personHash];
    PersonVersion storage version = versions[versionIndex - 1];
    uint64 listPosition = previous.listPosition;
    if (previous.versionIndex != 0) {
      versions[previous.versionIndex - 1].endorsementCount--;
    } else {
      bytes32[] storage endorsedPersons = userEndorsedPersons[msg.sender];
      listPosition = (endorsedPersons.length + 1).toUint64();
      endorsedPersons.push(personHash);
    }
    version.endorsementCount++;
    if (tokenId != 0) selected.cumulativeEndorsementCount++;
    _endorsements[personHash][msg.sender] = Endorsement(
      version.versionIndex,
      tokenId.toUint64(),
      listPosition
    );
    _lineage().onEndorsementSet(personHash, msg.sender, versionIndex);

    address recipientAddress = address(0);
    address protocolRecipientAddress = address(0);
    uint256 recipientShareAmount = 0;
    if (fee > 0) {
      recipientAddress = tokenId == 0 ? version.addedBy : ownerOf(tokenId);
      uint256 protocolShare = (fee * protocolEndorsementFeeBps) / FEE_BPS_DENOMINATOR;
      recipientShareAmount = fee - protocolShare;
      if (recipientShareAmount > 0) {
        bool okRecipient = tokenContract.transferFrom(
          msg.sender,
          recipientAddress,
          recipientShareAmount
        );
        if (!okRecipient) revert EndorsementFeeTransferFailed();
      }
      if (protocolShare > 0) {
        protocolRecipientAddress = owner();
        if (protocolRecipientAddress == address(0)) {
          tokenContract.burnFrom(msg.sender, protocolShare);
        } else {
          bool okOwner = tokenContract.transferFrom(
            msg.sender,
            protocolRecipientAddress,
            protocolShare
          );
          if (!okOwner) revert EndorsementFeeTransferFailed();
        }
      }
    }

    emit PersonVersionEndorsed(
      personHash,
      msg.sender,
      versionIndex,
      tokenId,
      recipientAddress,
      recipientShareAmount,
      protocolRecipientAddress,
      fee - recipientShareAmount,
      fee,
      block.timestamp
    );
  }

  function cancelEndorsement(
    bytes32 personHash,
    uint256 expectedVersionIndex,
    uint256 expectedTokenId
  ) external nonReentrant {
    if (personHash == bytes32(0)) revert InvalidPersonHash();

    Endorsement storage endorsement = _endorsements[personHash][msg.sender];
    uint256 versionIndex = endorsement.versionIndex;
    if (versionIndex == 0) revert NotEndorsed();
    if (versionIndex != expectedVersionIndex || endorsement.tokenId != expectedTokenId) {
      revert EndorsementTargetChanged();
    }

    personVersions[personHash][versionIndex - 1].endorsementCount--;
    bytes32[] storage endorsedPersons = userEndorsedPersons[msg.sender];
    uint256 arrayIndex = endorsement.listPosition - 1;
    uint256 lastIndex = endorsedPersons.length - 1;
    if (arrayIndex != lastIndex) {
      bytes32 lastPersonHash = endorsedPersons[lastIndex];
      endorsedPersons[arrayIndex] = lastPersonHash;
      _endorsements[lastPersonHash][msg.sender].listPosition = endorsement.listPosition;
    }
    endorsedPersons.pop();
    delete _endorsements[personHash][msg.sender];
    _lineage().onEndorsementCleared(personHash, msg.sender);

    emit EndorsementCancelled(personHash, msg.sender, versionIndex, block.timestamp);
  }

  /// @notice Pin a version's NFT for your own display, or pass zero to follow new mints.
  function setPinnedTokenId(
    bytes32 personHash,
    uint256 versionIndex,
    uint256 tokenId
  ) external validPersonAndVersion(personHash, versionIndex) {
    if (tokenId != 0) {
      TokenRecord storage record = _tokens[tokenId];
      if (record.personHash != personHash || record.versionIndex != versionIndex) {
        revert InvalidPinnedToken();
      }
    }
    pinnedTokenIdOf[personHash][versionIndex][msg.sender] = tokenId;
    emit PinnedTokenChanged(personHash, versionIndex, msg.sender, tokenId);
  }

  function addTrustedEndorser(
    bytes32 personHash,
    uint256 versionIndex,
    address account
  ) external validPersonAndVersion(personHash, versionIndex) {
    _requireTrustedEndorserManager(personHash, versionIndex);
    _addTrustedEndorserInternal(personHash, versionIndex, account);
  }

  function removeTrustedEndorser(
    bytes32 personHash,
    uint256 versionIndex,
    address account
  ) external validPersonAndVersion(personHash, versionIndex) {
    _requireTrustedEndorserManager(personHash, versionIndex);
    if (account == address(0)) revert InvalidTrustedEndorser();
    uint256 index = trustedEndorserIndex[personHash][versionIndex][account];
    if (index == 0) revert TrustedEndorserNotFound();

    uint256 arrayIdx = index - 1;
    uint256 lastIdx = trustedEndorsers[personHash][versionIndex].length - 1;

    if (arrayIdx != lastIdx) {
      address lastAccount = trustedEndorsers[personHash][versionIndex][lastIdx];
      trustedEndorsers[personHash][versionIndex][arrayIdx] = lastAccount;
      trustedEndorserIndex[personHash][versionIndex][lastAccount] = index;
    }

    trustedEndorsers[personHash][versionIndex].pop();
    delete trustedEndorserIndex[personHash][versionIndex][account];
    delete trustedEndorserOf[personHash][versionIndex][account];
    _lineage().onTrustedEndorserSet(personHash, versionIndex, account, false);

    emit TrustedEndorserRemoved(personHash, versionIndex, account);
  }

  function mintPersonVersionNFT(
    ProofEnvelope calldata proof,
    DisclosureBindingPublicSignals calldata publicSignals,
    uint256 versionIndex,
    string calldata _tokenURI,
    PersonCoreInfo calldata coreInfo,
    bytes calldata storyPayload,
    bytes32 expectedStoryPayloadHash
  ) external nonReentrant {
    bytes32 personHash = _wrapIdentityCommitmentAsPersonHash(publicSignals.identityCommitment);
    if (personHash == bytes32(0)) revert InvalidPersonHash();
    if (versionIndex == 0 || versionIndex > personVersions[personHash].length) {
      revert InvalidVersionIndex();
    }
    if (publicSignals.minter != uint256(uint160(msg.sender))) revert CallerMismatch();

    _validateMintInput(personHash, versionIndex, _tokenURI, coreInfo);
    _verifyMintProof(proof, publicSignals);
    _validateMintBindings(publicSignals, coreInfo);
    AdultAgeGate.enforceAdult(
      coreInfo.basicInfo.isBirthBC,
      coreInfo.basicInfo.birthYear,
      coreInfo.basicInfo.birthMonth,
      coreInfo.basicInfo.birthDay
    );

    uint256 newTokenId = _mintInternal(
      personHash,
      versionIndex,
      _tokenURI,
      coreInfo,
      storyPayload,
      expectedStoryPayloadHash
    );

    emit PersonNFTMinted(
      personHash,
      newTokenId,
      msg.sender,
      versionIndex,
      _tokenURI,
      block.timestamp
    );
  }

  function tokenURI(uint256 tokenId) public view virtual override returns (string memory) {
    _requireOwned(tokenId);
    return _tokenURIs[tokenId];
  }

  function updateTokenURI(uint256 tokenId, string calldata newURI) external {
    if (_ownerOf(tokenId) != msg.sender) revert MustBeNFTHolder();
    if (bytes(newURI).length > MAX_LONG_TEXT_LENGTH) revert InvalidTokenURI();

    string memory oldURI = _tokenURIs[tokenId];
    if (bytes(oldURI).length > 0) {
      tokenURIHistory[tokenId].push(oldURI);
    }
    _tokenURIs[tokenId] = newURI;
    emit TokenURIUpdated(tokenId, msg.sender, oldURI, newURI);
  }

  function updateEndorsementFee(uint256 newBps) external onlyOwner {
    if (newBps > PROTOCOL_FEE_BPS_MAX) revert ProtocolFeeTooHigh();
    uint256 previous = protocolEndorsementFeeBps;
    if (previous == newBps) {
      return;
    }
    protocolEndorsementFeeBps = newBps;
    emit EndorsementFeeUpdated(previous, newBps);
  }

  /// @notice Active endorsement target. Version zero means none, token zero selects the contributor.
  function endorsementOf(
    bytes32 personHash,
    address endorser
  ) external view returns (uint256 versionIndex, uint256 tokenId) {
    Endorsement storage endorsement = _endorsements[personHash][endorser];
    return (endorsement.versionIndex, endorsement.tokenId);
  }

  function versionEndorsementCount(
    bytes32 personHash,
    uint256 arrayIndex
  ) external view returns (uint256) {
    PersonVersion[] storage versions = personVersions[personHash];
    return arrayIndex < versions.length ? versions[arrayIndex].endorsementCount : 0;
  }

  /// @notice NFT origin and cumulative endorsements, including reselections.
  function tokenRecord(
    uint256 tokenId
  )
    external
    view
    returns (bytes32 personHash, uint256 versionIndex, uint256 cumulativeEndorsementCount)
  {
    TokenRecord storage record = _tokens[tokenId];
    return (record.personHash, record.versionIndex, record.cumulativeEndorsementCount);
  }

  /// @notice Latest NFT and total minted for a version. Both are zero for an empty version.
  function versionTokenSummary(
    bytes32 personHash,
    uint256 versionIndex
  ) external view returns (uint256 latestTokenId, uint256 tokenCount) {
    uint256[] storage tokenIds = _versionTokens[personHash][versionIndex];
    tokenCount = tokenIds.length;
    if (tokenCount != 0) latestTokenId = tokenIds[tokenCount - 1];
  }

  /// @notice NFT at a zero-based mint index with its current owner and lifetime endorsements.
  function versionTokenAt(
    bytes32 personHash,
    uint256 versionIndex,
    uint256 index
  )
    external
    view
    returns (uint256 tokenId, address tokenOwner, uint256 cumulativeEndorsementCount)
  {
    tokenId = _versionTokens[personHash][versionIndex][index];
    tokenOwner = ownerOf(tokenId);
    cumulativeEndorsementCount = _tokens[tokenId].cumulativeEndorsementCount;
  }

  function personVersionsCount(bytes32 personHash) external view returns (uint256) {
    return personVersions[personHash].length;
  }

  function personVersionAt(
    bytes32 personHash,
    uint256 arrayIndex
  ) external view returns (PersonVersion memory) {
    return personVersions[personHash][arrayIndex];
  }

  function childrenCount(
    bytes32 parentHash,
    uint256 parentVersionIndex
  ) external view returns (uint256) {
    return childrenOf[parentHash][parentVersionIndex].length;
  }

  function tokenURIHistoryCount(uint256 tokenId) external view returns (uint256) {
    _requireOwned(tokenId);
    return tokenURIHistory[tokenId].length;
  }

  function userEndorsedPersonsCount(address user) external view returns (uint256) {
    return userEndorsedPersons[user].length;
  }

  function userEndorsedPersonAt(address user, uint256 index) external view returns (bytes32) {
    return userEndorsedPersons[user][index];
  }

  function trustedEndorsersCount(
    bytes32 personHash,
    uint256 versionIndex
  ) external view returns (uint256) {
    return trustedEndorsers[personHash][versionIndex].length;
  }

  function trustedEndorserAt(
    bytes32 personHash,
    uint256 versionIndex,
    uint256 index
  ) external view returns (address) {
    return trustedEndorsers[personHash][versionIndex][index];
  }

  receive() external payable {
    revert DirectNativeCurrencyNotAccepted();
  }

  fallback() external payable {
    revert DirectNativeCurrencyNotAccepted();
  }
}
