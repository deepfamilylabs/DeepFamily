// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

contract StubPersonCommitmentVerifier {
  bool private immutable SHOULD_VERIFY;

  constructor(bool _shouldVerify) {
    SHOULD_VERIFY = _shouldVerify;
  }

  function verifyProof(
    uint256[2] calldata,
    uint256[2][2] calldata,
    uint256[2] calldata,
    uint256[4] calldata
  ) external view returns (bool) {
    return SHOULD_VERIFY;
  }
}
