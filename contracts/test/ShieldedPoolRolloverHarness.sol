// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ShieldedErc20Pool} from "../shielded/ShieldedErc20Pool.sol";

contract ShieldedPoolRolloverHarness is ShieldedErc20Pool {
  constructor(
    address token,
    address lineageIndex,
    address verifierAdapter,
    address authorizationState,
    address receiveVerifier
  ) ShieldedErc20Pool(token, lineageIndex, verifierAdapter, authorizationState, receiveVerifier) {}

  function seedFullShard() external {
    Shard storage shard = _shards[0];
    shard.size = MAX_SHARD_LEAVES;
    shard.depth = NOTE_TREE_DEPTH;
    shard.root = 1;
    shard.knownRoots[1] = true;
  }

  function seedKnownRoot(uint256 shardId, uint256 noteRoot) external {
    _shards[shardId].knownRoots[noteRoot] = true;
  }
}
