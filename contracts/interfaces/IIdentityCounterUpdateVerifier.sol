// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @dev The proof binds the canonical alias to a nonzero identity secret and proves an exact
/// uint64 increment. The nullifier binds the chain and state contract. The state contract
/// checks the live counter and computes the root.
interface IIdentityCounterUpdateVerifier {
  function verifyProof(
    bytes calldata proof,
    uint256[6] calldata inputs
  ) external view returns (bool);
}
