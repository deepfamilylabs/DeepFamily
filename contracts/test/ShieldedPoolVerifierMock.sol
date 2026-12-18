// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IShieldedPoolVerifierAdapter} from "../interfaces/IShieldedPoolVerifierAdapter.sol";

// Accepts abi.encode(purpose, publicSignals) without cryptographic verification.
contract ShieldedPoolVerifierMock is IShieldedPoolVerifierAdapter {
  function supportsPurpose(uint8 purpose) external pure returns (bool) {
    return purpose >= 2 && purpose <= 6;
  }

  function supportsShieldedPool() external pure returns (bool) {
    return true;
  }

  function verifyProof(
    uint8 purpose,
    uint8 proofEncodingId,
    bytes calldata proof,
    uint256[] calldata publicSignals
  ) external pure returns (bool) {
    if (proofEncodingId != 1) return false;
    return keccak256(proof) == keccak256(abi.encode(purpose, publicSignals));
  }
}
