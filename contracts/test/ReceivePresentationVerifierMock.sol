// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IReceivePresentationVerifier} from "../interfaces/IReceivePresentationVerifier.sol";

contract ReceivePresentationVerifierMock is IReceivePresentationVerifier {
  error InvalidZKProof();

  function verifyProof(bytes calldata proof, uint256[11] calldata inputs) external pure {
    if (keccak256(proof) != keccak256(abi.encode(inputs))) revert InvalidZKProof();
  }
}
