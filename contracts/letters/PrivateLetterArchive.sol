// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {BlobArchive} from "../family/BlobArchive.sol";
import {IDeepFamilyArchive} from "../interfaces/IDeepFamilyArchive.sol";
import {IIdentityAuthorizationState} from "../interfaces/IIdentityAuthorizationState.sol";
import {IReceivePresentationVerifier} from "../interfaces/IReceivePresentationVerifier.sol";
import {ICanonicalLetterPoolFactory} from "../interfaces/ICanonicalLetterPoolFactory.sol";

/**
 * @notice Authenticated private letters, stored as immutable encrypted archive blobs.
 * @dev Letter registration has no personHash/NFT and needs no recipient permission list.
 *      Registration verifies its fixed circuit before creating a blob and scopes message
 *      uniqueness to the proved recipient binding.
 */
contract PrivateLetterArchive is BlobArchive {
  error InvalidDeepFamilyAddress();
  error InvalidLetterConfiguration();
  error InvalidLetterField();
  error ExpiredReceiveCode();
  error MessageAlreadyRegistered();
  error InvalidLetterProof();

  struct Delivery {
    uint128 messageId;
    uint256 checkpointId;
    uint64 asOf;
    // asOf plus the proof's fixed 15-minute lifetime. The code's own expiry stays private.
    uint64 deadline;
    uint256 recipientBinding;
  }

  struct LetterRecord {
    IDeepFamilyArchive.BlobRef blob;
    uint256 recipientBinding;
    uint64 registeredAt;
    uint64 deadline;
  }

  uint256 private constant SCALAR_FIELD =
    21888242871839275222246405745257275088548364400416034343698204186575808495617;
  address public immutable DEEP_FAMILY;
  IIdentityAuthorizationState public immutable AUTHORIZATION_STATE;
  IReceivePresentationVerifier public immutable LETTER_VERIFIER;
  ICanonicalLetterPoolFactory public immutable POOL_FACTORY;
  uint256 public creationBlock;
  mapping(uint128 messageId => mapping(uint256 recipientBinding => LetterRecord record))
    private _letters;
  uint256 public letterCount;

  event LetterRegistered(
    uint128 indexed messageId,
    IDeepFamilyArchive.BlobRef blob,
    uint256 recipientBinding,
    uint64 deadline,
    uint64 registeredAt
  );

  constructor(
    address deepFamily,
    address authorizationState,
    address letterVerifier,
    address poolFactory
  ) {
    if (deepFamily.code.length == 0) revert InvalidDeepFamilyAddress();
    if (
      authorizationState.code.length == 0 ||
      letterVerifier.code.length == 0 ||
      poolFactory.code.length == 0
    ) revert InvalidLetterConfiguration();
    DEEP_FAMILY = deepFamily;
    AUTHORIZATION_STATE = IIdentityAuthorizationState(authorizationState);
    LETTER_VERIFIER = IReceivePresentationVerifier(letterVerifier);
    POOL_FACTORY = ICanonicalLetterPoolFactory(poolFactory);
    if (POOL_FACTORY.AUTHORIZATION_STATE() != authorizationState) {
      revert InvalidLetterConfiguration();
    }
    creationBlock = block.number;
  }

  function usedMessage(
    uint128 messageId,
    uint256 recipientBinding
  ) public view returns (bool registered) {
    return _letters[messageId][recipientBinding].recipientBinding != 0;
  }

  function letterRecord(
    uint128 messageId,
    uint256 recipientBinding
  ) external view returns (LetterRecord memory) {
    return _letters[messageId][recipientBinding];
  }

  function registerLetter(
    Delivery calldata delivery,
    bytes calldata ciphertext,
    bytes calldata proof
  ) external {
    (uint256[11] memory inputs, bytes32 ciphertextHash) = _deliveryInputs(delivery, ciphertext);
    try LETTER_VERIFIER.verifyProof(proof, inputs) {} catch {
      revert InvalidLetterProof();
    }
    _register(delivery, ciphertext, ciphertextHash);
  }

  function _deliveryInputs(
    Delivery calldata delivery,
    bytes calldata ciphertext
  ) private view returns (uint256[11] memory inputs, bytes32 ciphertextHash) {
    if (block.timestamp >= delivery.deadline) revert ExpiredReceiveCode();
    if (delivery.messageId == 0) revert InvalidLetterField();
    if (usedMessage(delivery.messageId, delivery.recipientBinding))
      revert MessageAlreadyRegistered();
    if (
      delivery.recipientBinding == 0 ||
      delivery.recipientBinding >= SCALAR_FIELD ||
      delivery.checkpointId >= SCALAR_FIELD
    ) revert InvalidLetterField();
    if (ciphertext.length == 0) revert InvalidPayloadLength();
    uint256 counterRoot = AUTHORIZATION_STATE.validateCheckpoint(
      delivery.checkpointId,
      delivery.asOf
    );
    ciphertextHash = keccak256(ciphertext);
    inputs = [
      block.chainid,
      uint256(uint160(address(this))),
      1,
      uint256(delivery.messageId),
      uint256(ciphertextHash) & type(uint128).max,
      uint256(ciphertextHash) >> 128,
      delivery.checkpointId,
      counterRoot,
      uint256(delivery.asOf),
      uint256(delivery.deadline),
      delivery.recipientBinding
    ];
  }

  function _register(
    Delivery calldata delivery,
    bytes calldata ciphertext,
    bytes32 ciphertextHash
  ) private {
    // All external verification calls above use STATICCALL. No unverified archive entry exists.
    IDeepFamilyArchive.BlobRef memory blob = _storeBlob(ciphertext, ciphertextHash);
    uint64 timestamp = uint64(block.timestamp);
    ++letterCount;
    _letters[delivery.messageId][delivery.recipientBinding] = LetterRecord({
      blob: blob,
      recipientBinding: delivery.recipientBinding,
      registeredAt: timestamp,
      deadline: delivery.deadline
    });
    emit LetterRegistered(
      delivery.messageId,
      blob,
      delivery.recipientBinding,
      delivery.deadline,
      timestamp
    );
  }
}
