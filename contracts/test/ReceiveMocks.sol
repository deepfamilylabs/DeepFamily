// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IIdentityCounterUpdateVerifier} from "../interfaces/IIdentityCounterUpdateVerifier.sol";
import {IReceivePresentationVerifier} from "../interfaces/IReceivePresentationVerifier.sol";

// These verifier mocks compare encoded inputs without authenticating proofs.
contract IdentityCounterVerifierMock is IIdentityCounterUpdateVerifier {
  function verifyProof(
    bytes calldata proof,
    uint256[6] calldata inputs
  ) external pure returns (bool) {
    return keccak256(proof) == keccak256(abi.encode(inputs));
  }
}

contract ReceivePresentationVerifierMock is IReceivePresentationVerifier {
  error InvalidZKProof();

  function verifyProof(bytes calldata proof, uint256[11] calldata inputs) external pure {
    if (keccak256(proof) != keccak256(abi.encode(inputs))) revert InvalidZKProof();
  }
}

contract PrivateLetterPoolFactoryMock {
  address public immutable AUTHORIZATION_STATE;

  constructor(address state) {
    AUTHORIZATION_STATE = state;
  }
}
