// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @dev Revert unless the private credential is valid at asOf for the supplied counter root
/// and binds this recipient and operation to the current chain and consumer.
interface IReceivePresentationVerifier {
  // chain, consumer, action, messageId or output slot, hashLo, hashHi, checkpoint,
  // counterRoot, asOf, deadline (asOf + 15 minutes), recipient binding.
  function verifyProof(bytes calldata proof, uint256[11] calldata inputs) external view;
}
