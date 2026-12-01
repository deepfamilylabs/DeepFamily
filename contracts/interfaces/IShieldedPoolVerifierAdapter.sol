// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IProofVerifierAdapter} from "./IProofVerifierAdapter.sol";

interface IShieldedPoolVerifierAdapter is IProofVerifierAdapter {
  /** @notice Whether all proof routes used by a standard shielded pool are configured. */
  function supportsShieldedPool() external view returns (bool);
}
