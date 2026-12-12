// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @dev Callers must bind the public signals to the operation being authorized.
interface IProofVerifierAdapter {
  function supportsPurpose(uint8 purpose) external view returns (bool);

  /// @dev Unsupported encodings revert with UnsupportedProofEncoding. Malformed payloads
  /// or signal counts revert with MalformedProofData. Invalid proofs return false.
  function verifyProof(
    uint8 purpose,
    uint8 proofEncodingId,
    bytes calldata proofData,
    uint256[] calldata publicSignals
  ) external view returns (bool ok);
}
