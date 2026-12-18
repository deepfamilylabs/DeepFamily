// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ShieldedErc20Pool} from "../shielded/ShieldedErc20Pool.sol";

// The synthetic subtree exercises depth-32 writes without proving leaf membership.
contract ShieldedPoolDepthHarness is ShieldedErc20Pool {
  constructor(
    address token,
    address lineageIndex,
    address verifierAdapter,
    address authorizationState,
    address receiveVerifier
  ) ShieldedErc20Pool(token, lineageIndex, verifierAdapter, authorizationState, receiveVerifier) {}

  function seedSyntheticLeftSubtree(uint256 leftRoot) external {
    Shard storage shard = _shards[0];
    if (shard.size != 0 || leftRoot == 0 || leftRoot >= SNARK_SCALAR_FIELD) {
      revert InvalidActionData();
    }
    uint256 size = uint256(1) << 31;
    shard.size = size;
    shard.depth = 31;
    shard.root = leftRoot;
    shard.nodes[31][0] = leftRoot;
    shard.knownRoots[leftRoot] = true;
  }
}
