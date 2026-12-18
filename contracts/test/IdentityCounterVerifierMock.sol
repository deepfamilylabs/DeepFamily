// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IIdentityCounterUpdateVerifier} from "../interfaces/IIdentityCounterUpdateVerifier.sol";

// This verifier mock compares encoded inputs without authenticating proofs.
contract IdentityCounterVerifierMock is IIdentityCounterUpdateVerifier {
  function verifyProof(
    bytes calldata proof,
    uint256[6] calldata inputs
  ) external pure returns (bool) {
    return keccak256(proof) == keccak256(abi.encode(inputs));
  }
}
