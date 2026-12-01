// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IDeepFamilyLineageIndex} from "./IDeepFamilyLineageIndex.sol";
import {IIdentityAuthorizationState} from "./IIdentityAuthorizationState.sol";
import {IReceivePresentationVerifier} from "./IReceivePresentationVerifier.sol";
import {IShieldedPoolVerifierAdapter} from "./IShieldedPoolVerifierAdapter.sol";

/** @notice Immutable pool configuration used when registering and discovering assets. */
interface IShieldedPoolConfiguration {
  function assetKind() external pure returns (uint8);

  function protocolVersion() external pure returns (uint256);

  function creationBlock() external view returns (uint256);

  function LINEAGE_INDEX() external view returns (IDeepFamilyLineageIndex);

  function AUTHORIZATION_STATE() external view returns (IIdentityAuthorizationState);

  function RECEIVE_VERIFIER() external view returns (IReceivePresentationVerifier);

  function VERIFIER() external view returns (IShieldedPoolVerifierAdapter);
}
