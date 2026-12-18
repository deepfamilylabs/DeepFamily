// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ValidityWindow} from "../libraries/ValidityWindow.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {LeanMerklePath} from "../libraries/LeanMerklePath.sol";
import {IDeepFamilyLineageIndex} from "../interfaces/IDeepFamilyLineageIndex.sol";
import {IShieldedPoolVerifierAdapter} from "../interfaces/IShieldedPoolVerifierAdapter.sol";
import {ProofConstants} from "../libraries/ProofConstants.sol";
import {IIdentityAuthorizationState} from "../interfaces/IIdentityAuthorizationState.sol";
import {IReceivePresentationVerifier} from "../interfaces/IReceivePresentationVerifier.sol";

/// @dev The circuits enforce note ownership, value conservation and ciphertext binding
/// for private transitions. The pool checks asset transfers at deposit and withdrawal.
abstract contract ShieldedPoolCore is ReentrancyGuardTransient {
  error InvalidConstructorAddress();
  error InvalidPoolVerifier();
  error InvalidAmount();
  error InvalidRecipient();
  error InvalidActionData();
  error InvalidFieldElement();
  error InvalidCiphertext();
  error DuplicateCommitment();
  error NullifierAlreadySpent();
  error UnknownNoteRoot();
  error UnknownLineageRoot();
  error InvalidClaimTime();
  error InvalidZKProof();
  error UnexpectedTokenTransfer();
  error InsufficientCollateral();
  error InvalidLeafIndex();
  error InvalidReceiveAuthorization();
  error ExpiredReceiveCode();
  error InvalidReceiveProof();

  enum Action {
    Shield,
    Fund,
    Claim,
    PrivateTransfer,
    Unshield
  }

  struct ReceiveAuthorization {
    uint256 checkpointId;
    uint64 asOf;
    // The 15-minute proof deadline is distinct from the private receive code expiry.
    uint64 deadline;
    uint256 recipientBinding;
    bytes proof;
  }

  /// @dev Shield uses two zero-filled inputs. Initial Fund repeats the first shard and root.
  /// Four-input proofs use verified placeholders for unused slots.
  struct ActionData {
    uint256[] inputShardIds;
    uint256[] inputRoots;
    uint256[] inputNullifiers;
    uint256[3] periodNullifiers;
    uint256[2] outputCommitments;
    bytes[2] outputCiphertexts;
    // Fund and Claim use the endorsement and trusted roots from one checkpoint.
    uint256 relation0;
    uint256 relation1;
    uint256 asOf;
    uint256 lineageCheckpointId;
    // Fund uses 0 for initial enrollment and 1 for continuation.
    uint256 fundMode;
    // Fund uses 0 for encrypted owner budgets and 1 for public identity budgets.
    uint256 budgetKind;
    ReceiveAuthorization[2] receiveAuthorizations;
  }

  struct Shard {
    uint256 size;
    uint256 depth;
    uint256 root;
    mapping(uint256 level => mapping(uint256 index => uint256 node)) nodes;
    mapping(uint256 root => bool known) knownRoots;
  }

  uint256 public constant NOTE_TREE_DEPTH = 32;
  uint256 public constant MAX_SHARD_LEAVES = uint256(1) << NOTE_TREE_DEPTH;
  uint256 public constant CIPHERTEXT_BYTES = 512;
  uint256 public constant ACTION_PROOF_LIFETIME = 2 hours;
  uint256 public constant SNARK_SCALAR_FIELD =
    21888242871839275222246405745257275088548364400416034343698204186575808495617;

  IDeepFamilyLineageIndex public immutable LINEAGE_INDEX;
  IShieldedPoolVerifierAdapter public immutable VERIFIER;
  IIdentityAuthorizationState public immutable AUTHORIZATION_STATE;
  IReceivePresentationVerifier public immutable RECEIVE_VERIFIER;

  // Assigned once so recovery can include deposits made before factory registration.
  uint256 public creationBlock;
  uint256 public currentShardId;
  uint256 public totalShielded;
  /// @notice Total emitted nullifiers, including placeholders and claim-period slots.
  uint256 public nullifierCount;
  mapping(uint256 shardId => Shard shard) internal _shards;
  mapping(uint256 nullifier => bool spent) public nullifierSpent;
  mapping(uint256 commitment => bool exists) public commitmentExists;

  /// @dev Public funding stores a budget opening in the ciphertext field.
  event NoteAppended(
    uint256 indexed shardId,
    uint256 indexed leafIndex,
    uint256 commitment,
    uint256 root,
    bytes ciphertext
  );
  event NullifierSpent(uint256 nullifier);
  event ActionExecuted(uint8 action, uint256 inputShardId0, uint256 inputShardId1);

  constructor(
    address lineageIndex,
    address verifier,
    address authorizationState,
    address receiveVerifier
  ) {
    if (
      lineageIndex.code.length == 0 ||
      verifier.code.length == 0 ||
      authorizationState.code.length == 0 ||
      receiveVerifier.code.length == 0
    ) {
      revert InvalidConstructorAddress();
    }
    LINEAGE_INDEX = IDeepFamilyLineageIndex(lineageIndex);
    VERIFIER = IShieldedPoolVerifierAdapter(verifier);
    try VERIFIER.supportsShieldedPool() returns (bool supported) {
      if (!supported) revert InvalidPoolVerifier();
    } catch {
      revert InvalidPoolVerifier();
    }
    AUTHORIZATION_STATE = IIdentityAuthorizationState(authorizationState);
    RECEIVE_VERIFIER = IReceivePresentationVerifier(receiveVerifier);
    creationBlock = block.number;
  }

  function assetKind() external pure virtual returns (uint8);

  function protocolVersion() external pure returns (uint256) {
    return 1;
  }

  function _validateAmount(uint256 amount) internal pure {
    if (amount == 0 || amount > type(uint128).max) revert InvalidAmount();
  }

  function _assetBalance() internal view virtual returns (uint256);

  function _pay(address recipient, uint256 amount) internal virtual;

  function _assertCollateral() internal view {
    if (_assetBalance() < totalShielded) revert InsufficientCollateral();
  }

  /** @dev Initial Fund enforces eligibleFrom == asOf + ACTION_PROOF_LIFETIME. */
  function fund(ActionData calldata data, bytes calldata proof) external nonReentrant {
    _privateAction(Action.Fund, data, proof);
  }

  /// @notice Claims create shielded notes for full days since the heir became eligible.
  function claim(ActionData calldata data, bytes calldata proof) external nonReentrant {
    _privateAction(Action.Claim, data, proof);
  }

  function privateTransfer(ActionData calldata data, bytes calldata proof) external nonReentrant {
    _privateAction(Action.PrivateTransfer, data, proof);
  }

  function unshield(
    address recipient,
    uint256 amount,
    ActionData calldata data,
    bytes calldata proof
  ) external nonReentrant {
    if (recipient == address(0) || recipient == address(this)) revert InvalidRecipient();
    _validateAmount(amount);
    _execute(Action.Unshield, data, proof, amount, recipient);
    _spendInputs(data, false);
    _appendOutputs(Action.Unshield, data);
    totalShielded -= amount;
    _pay(recipient, amount);
    _assertCollateral();
  }

  function noteShard(
    uint256 shardId
  ) external view returns (uint256 size, uint256 depth, uint256 root) {
    Shard storage shard = _shards[shardId];
    return (shard.size, shard.depth, shard.root);
  }

  function isKnownNoteRoot(uint256 shardId, uint256 candidate) external view returns (bool) {
    return candidate != 0 && _shards[shardId].knownRoots[candidate];
  }

  /// @notice Querying a remote RPC reveals the leaf of interest. Rebuild locally for privacy.
  function getNoteMerkleProof(
    uint256 shardId,
    uint256 leafIndex
  )
    external
    view
    returns (
      uint256 leaf,
      uint256 proofRoot,
      uint256 proofIndex,
      uint256 proofDepth,
      uint256[] memory siblings
    )
  {
    Shard storage shard = _shards[shardId];
    if (leafIndex >= shard.size) revert InvalidLeafIndex();
    leaf = shard.nodes[0][leafIndex];
    proofRoot = shard.root;
    (proofIndex, proofDepth, siblings) = LeanMerklePath.proof(
      shard.nodes,
      shard.size,
      shard.depth,
      leafIndex
    );
  }

  function _privateAction(Action action, ActionData calldata data, bytes calldata proof) private {
    _execute(action, data, proof, 0, address(0));
    _spendInputs(data, action == Action.Claim);
    _appendOutputs(action, data);
  }

  function _execute(
    Action action,
    ActionData calldata data,
    bytes calldata proof,
    uint256 amount,
    address recipient
  ) internal view {
    bool isShield = action == Action.Shield;
    bool isClaim = action == Action.Claim;
    bool isInitialFund = action == Action.Fund && data.fundMode == 0;
    uint256 capacity = _inputCount(action, data.inputNullifiers.length);
    if (isShield) capacity = 2;
    if (
      data.inputNullifiers.length != capacity ||
      data.inputShardIds.length != capacity ||
      data.inputRoots.length != capacity
    ) revert InvalidActionData();
    if (action == Action.Fund) {
      if (data.fundMode > 1 || data.budgetKind > 1) revert InvalidActionData();
    } else if (data.fundMode != 0 || data.budgetKind != 0) revert InvalidActionData();
    for (uint256 i = 0; i < capacity; ++i) {
      if (isShield) {
        if (data.inputShardIds[i] != 0 || data.inputRoots[i] != 0 || data.inputNullifiers[i] != 0)
          revert InvalidActionData();
      } else {
        _requireField(data.inputShardIds[i]);
        _requireNonzeroField(data.inputRoots[i]);
        _requireNonzeroField(data.inputNullifiers[i]);
        if (!_shards[data.inputShardIds[i]].knownRoots[data.inputRoots[i]]) {
          revert UnknownNoteRoot();
        }
        if (nullifierSpent[data.inputNullifiers[i]]) revert NullifierAlreadySpent();
        for (uint256 j = 0; j < i; ++j) {
          if (data.inputNullifiers[i] == data.inputNullifiers[j]) revert NullifierAlreadySpent();
        }
      }
    }
    for (uint256 i = 0; i < 2; ++i) {
      _requireNonzeroField(data.outputCommitments[i]);
      if (commitmentExists[data.outputCommitments[i]]) revert DuplicateCommitment();
      if (data.outputCiphertexts[i].length != CIPHERTEXT_BYTES) {
        revert InvalidCiphertext();
      }
    }
    if (data.outputCommitments[0] == data.outputCommitments[1]) {
      revert DuplicateCommitment();
    }
    // Chain recovery requires a distinct envelope for each output.
    bytes32[2] memory ciphertextHashes = [
      keccak256(data.outputCiphertexts[0]),
      keccak256(data.outputCiphertexts[1])
    ];
    if (ciphertextHashes[0] == ciphertextHashes[1]) {
      revert InvalidCiphertext();
    }
    if (
      isInitialFund &&
      (data.inputShardIds[1] != data.inputShardIds[0] || data.inputRoots[1] != data.inputRoots[0])
    ) revert InvalidActionData();

    for (uint256 i = 0; i < data.periodNullifiers.length; ++i) {
      uint256 periodNullifier = data.periodNullifiers[i];
      if (isClaim) {
        _requireNonzeroField(periodNullifier);
        if (nullifierSpent[periodNullifier] || periodNullifier == data.inputNullifiers[0])
          revert NullifierAlreadySpent();
        for (uint256 j = 0; j < i; ++j) {
          if (periodNullifier == data.periodNullifiers[j]) revert NullifierAlreadySpent();
        }
      } else if (periodNullifier != 0) {
        revert InvalidActionData();
      }
    }
    if (isClaim || action == Action.Fund) {
      _requireNonzeroField(data.relation0);
      _requireNonzeroField(data.relation1);
      if (!ValidityWindow.fresh(block.timestamp, data.asOf, ACTION_PROOF_LIFETIME)) {
        revert InvalidClaimTime();
      }
      // The proof binds the roots and asOf. Checking createdAt <= asOf prevents reuse
      // with a later checkpoint that happens to have the same roots.
      if (
        !LINEAGE_INDEX.isKnownCheckpoint(
          data.lineageCheckpointId,
          data.relation0,
          data.relation1,
          data.asOf
        )
      ) revert UnknownLineageRoot();
    } else if (
      data.relation0 != 0 || data.relation1 != 0 || data.asOf != 0 || data.lineageCheckpointId != 0
    ) {
      revert InvalidActionData();
    }

    uint256[] memory signals = _publicSignals(action, data, amount, recipient, ciphertextHashes);
    for (uint256 i = 0; i < signals.length; ++i) {
      _requireField(signals[i]);
    }
    _verifyReceiveAuthorizations(action, data);
    if (
      !VERIFIER.verifyProof(
        ProofConstants.PROOF_PURPOSE_SHIELDED_ACTION_BASE + uint8(action),
        ProofConstants.PROOF_ENCODING_ID_ABI_GROTH16_ABC,
        proof,
        signals
      )
    ) revert InvalidZKProof();
  }

  /// @notice The receipt hash excludes authorizations and proofs.
  function receiveActionHash(ActionData calldata data) public pure returns (bytes32) {
    return
      keccak256(
        abi.encode(
          data.inputShardIds,
          data.inputRoots,
          data.inputNullifiers,
          data.periodNullifiers,
          data.outputCommitments,
          data.outputCiphertexts,
          data.relation0,
          data.relation1,
          data.asOf,
          data.lineageCheckpointId,
          data.fundMode,
          data.budgetKind
        )
      );
  }

  function _verifyReceiveAuthorizations(Action action, ActionData calldata data) private view {
    // The circuit has exactly two output slots. Bind both proofs to the same action digest.
    bytes32 actionHash = bytes32(0);
    if (
      data.receiveAuthorizations[0].recipientBinding != 0 ||
      data.receiveAuthorizations[1].recipientBinding != 0
    ) actionHash = receiveActionHash(data);
    _verifyReceiveSlot(action, data, 0, actionHash);
    _verifyReceiveSlot(action, data, 1, actionHash);
  }

  function _verifyReceiveSlot(
    Action action,
    ActionData calldata data,
    uint256 slot,
    bytes32 actionHash
  ) private view {
    ReceiveAuthorization calldata authorization = data.receiveAuthorizations[slot];
    bool required = action == Action.Fund && data.budgetKind == 0 && slot == 0;
    if (authorization.recipientBinding == 0) {
      if (
        required ||
        authorization.checkpointId != 0 ||
        authorization.asOf != 0 ||
        authorization.deadline != 0 ||
        authorization.proof.length != 0
      ) {
        revert InvalidReceiveAuthorization();
      }
      return;
    }
    if ((!required && action != Action.PrivateTransfer) || authorization.proof.length == 0) {
      revert InvalidReceiveAuthorization();
    }
    _requireNonzeroField(authorization.recipientBinding);
    _requireField(authorization.checkpointId);
    if (ValidityWindow.expired(block.timestamp, authorization.deadline))
      revert ExpiredReceiveCode();
    uint256 root = AUTHORIZATION_STATE.validateCheckpoint(
      authorization.checkpointId,
      authorization.asOf
    );
    uint256[11] memory inputs;
    inputs[0] = block.chainid;
    inputs[1] = uint256(uint160(address(this)));
    inputs[2] = action == Action.Fund ? 3 : 4;
    inputs[3] = slot;
    inputs[4] = uint128(uint256(actionHash));
    inputs[5] = uint256(actionHash) >> 128;
    inputs[6] = authorization.checkpointId;
    inputs[7] = root;
    inputs[8] = authorization.asOf;
    inputs[9] = authorization.deadline;
    inputs[10] = authorization.recipientBinding;
    try RECEIVE_VERIFIER.verifyProof(authorization.proof, inputs) {
      return;
    } catch {
      revert InvalidReceiveProof();
    }
  }

  // BEGIN GENERATED SHIELDED PUBLIC SIGNALS
  /**
   * @dev Generated by scripts/generate-shielded-signal-layout.mjs; do not edit.
   *      Field order and widths come from shielded-signal-layout.js and are checked against Circom.
   *      Shard IDs select accepted roots outside the proof; spend nullifiers remain global.
   */
  function _publicSignals(
    Action action,
    ActionData calldata data,
    uint256 amount,
    address recipient,
    bytes32[2] memory ciphertextHashes
  ) private view returns (uint256[] memory signals) {
    uint256 inputs = _inputCount(action, data.inputNullifiers.length);
    signals = new uint256[](
      6 +
        (action == Action.Fund ? 12 : 0) +
        (action != Action.Shield ? 2 * inputs : 0) +
        (action == Action.Claim ? 3 : 0) +
        (action == Action.Shield || action == Action.Unshield ? 1 : 0) +
        (action == Action.Unshield ? 1 : 0) +
        (action == Action.Fund || action == Action.Claim ? 3 : 0) +
        (action == Action.Fund ? 1 : 0) +
        (action == Action.PrivateTransfer ? 2 : 0)
    );
    uint256 n = 0;
    signals[n++] = block.chainid;
    signals[n++] = uint256(uint160(address(this)));
    if (action == Action.Fund) {
      signals[n++] = data.fundMode;
      signals[n++] = data.budgetKind;
      uint256[10] memory budget = data.budgetKind == 1
        ? _publicBudgetFields(data.outputCiphertexts[0])
        : [uint256(0), 0, 0, 0, 0, 0, 0, 0, 0, 0];
      for (uint256 i; i < 10; ++i) signals[n++] = budget[i];
    }
    if (action != Action.Shield) {
      for (uint256 i; i < inputs; ++i) signals[n++] = data.inputRoots[i];
      for (uint256 i; i < inputs; ++i) signals[n++] = data.inputNullifiers[i];
    }
    if (action == Action.Claim) {
      for (uint256 i; i < 3; ++i) signals[n++] = data.periodNullifiers[i];
    }
    for (uint256 i; i < 2; ++i) signals[n++] = data.outputCommitments[i];
    for (uint256 i; i < 2; ++i) signals[n++] = uint256(ciphertextHashes[i]) % SNARK_SCALAR_FIELD;
    if (action == Action.Shield || action == Action.Unshield) {
      signals[n++] = amount;
    }
    if (action == Action.Unshield) {
      signals[n++] = uint256(uint160(recipient));
    }
    if (action == Action.Fund || action == Action.Claim) {
      signals[n++] = data.relation0;
      signals[n++] = data.relation1;
      signals[n++] = data.asOf;
    }
    if (action == Action.Fund) {
      signals[n++] = data.receiveAuthorizations[0].recipientBinding;
    }
    if (action == Action.PrivateTransfer) {
      for (uint256 i; i < 2; ++i) signals[n++] = data.receiveAuthorizations[i].recipientBinding;
    }
  }
  // END GENERATED SHIELDED PUBLIC SIGNALS

  // Zero padding prevents private rule data from leaking through the public envelope.
  function _publicBudgetFields(
    bytes calldata envelope
  ) private pure returns (uint256[10] memory fields) {
    if (
      envelope.length != CIPHERTEXT_BYTES ||
      bytes4(envelope[:4]) != 0x4446534e ||
      uint8(envelope[4]) != 1 ||
      uint8(envelope[5]) != 5
    ) revert InvalidCiphertext();
    uint256[10] memory widths = [uint256(32), 8, 32, 16, 8, 32, 32, 16, 32, 4];
    uint256 offset = 6;
    for (uint256 i = 0; i < fields.length; ++i) {
      uint256 value = 0;
      for (uint256 j = 0; j < widths[i]; ++j) {
        value = (value << 8) | uint8(envelope[offset++]);
      }
      _requireField(value);
      fields[i] = value;
    }
    for (uint256 i = offset; i < CIPHERTEXT_BYTES; ++i) {
      if (envelope[i] != 0) revert InvalidCiphertext();
    }
    if (
      fields[0] == 0 ||
      fields[2] == 0 ||
      fields[3] == 0 ||
      fields[5] == 0 ||
      fields[6] == 0 ||
      fields[7] == 0 ||
      fields[8] == 0 ||
      fields[9] == 0
    ) revert InvalidFieldElement();
  }

  function _inputCount(Action action, uint256 valueInputCount) private pure returns (uint256) {
    if (action == Action.Shield) return 0;
    if (action == Action.Claim) return 1;
    if (action == Action.PrivateTransfer || action == Action.Unshield) {
      if (valueInputCount != 1 && valueInputCount != 4) revert InvalidActionData();
      return valueInputCount;
    }
    return 2;
  }

  function _spendInputs(ActionData calldata data, bool isClaim) internal {
    for (uint256 i = 0; i < data.inputNullifiers.length; ++i) {
      _spendNullifier(data.inputNullifiers[i]);
    }
    if (isClaim) {
      for (uint256 i = 0; i < data.periodNullifiers.length; ++i) {
        _spendNullifier(data.periodNullifiers[i]);
      }
    }
  }

  function _spendNullifier(uint256 nullifier) private {
    if (nullifierSpent[nullifier]) revert NullifierAlreadySpent();
    nullifierSpent[nullifier] = true;
    ++nullifierCount;
    emit NullifierSpent(nullifier);
  }

  function _appendOutputs(Action action, ActionData calldata data) internal {
    emit ActionExecuted(
      uint8(action),
      data.inputShardIds[0],
      data.inputShardIds.length > 1 ? data.inputShardIds[1] : data.inputShardIds[0]
    );
    commitmentExists[data.outputCommitments[0]] = true;
    _append(data.outputCommitments[0], data.outputCiphertexts[0]);
    commitmentExists[data.outputCommitments[1]] = true;
    _append(data.outputCommitments[1], data.outputCiphertexts[1]);
    // Even shard capacity keeps each pair together. Publishing the intermediate root
    // as spendable would expose the first commitment in a new shard.
    Shard storage shard = _shards[currentShardId];
    shard.knownRoots[shard.root] = true;
  }

  function _append(uint256 commitment, bytes calldata ciphertext) private {
    uint256 shardId = currentShardId;
    Shard storage shard = _shards[shardId];
    if (shard.size == MAX_SHARD_LEAVES) {
      shardId = ++currentShardId;
      shard = _shards[shardId];
    }
    uint256 leafIndex = shard.size;
    uint256 newSize = leafIndex + 1;
    uint256 treeDepth = shard.depth;
    if ((uint256(1) << treeDepth) < newSize) {
      ++treeDepth;
      shard.depth = treeDepth;
    }
    shard.size = newSize;
    uint256 newRoot = LeanMerklePath.writePath(
      shard.nodes,
      leafIndex,
      commitment,
      newSize,
      treeDepth
    );
    if (newRoot == 0) revert InvalidFieldElement();
    shard.root = newRoot;
    emit NoteAppended(shardId, leafIndex, commitment, newRoot, ciphertext);
  }

  function _requireField(uint256 value) private pure {
    if (value >= SNARK_SCALAR_FIELD) revert InvalidFieldElement();
  }

  function _requireNonzeroField(uint256 value) private pure {
    if (value == 0 || value >= SNARK_SCALAR_FIELD) revert InvalidFieldElement();
  }
}
