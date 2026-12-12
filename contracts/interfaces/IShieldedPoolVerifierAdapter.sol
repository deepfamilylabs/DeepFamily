// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IProofVerifierAdapter} from "./IProofVerifierAdapter.sol";

interface IShieldedPoolVerifierAdapter is IProofVerifierAdapter {
  function supportsShieldedPool() external view returns (bool);
}
