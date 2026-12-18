// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Poseidon} from "./Poseidon.sol";

/** @dev LeanIMT promotes an unpaired node. A present sibling with value zero is still hashed. */
library LeanMerklePath {
  struct Tree {
    uint256 size;
    uint256 depth;
    uint256 root;
    mapping(uint256 level => mapping(uint256 index => uint256 node)) nodes;
  }

  /// @return changed Whether replacing the leaf changed the committed Merkle root.
  function writeLeaf(
    Tree storage tree,
    uint256 index,
    uint256 leaf
  ) internal returns (bool changed) {
    uint256 newRoot = writePath(tree.nodes, index, leaf, tree.size, tree.depth);
    changed = newRoot != tree.root;
    if (changed) tree.root = newRoot;
  }

  function proof(
    mapping(uint256 => mapping(uint256 => uint256)) storage nodes,
    uint256 size,
    uint256 treeDepth,
    uint256 leafIndex
  ) internal view returns (uint256 proofIndex, uint256 proofDepth, uint256[] memory siblings) {
    uint256 levelSize = size;
    uint256 index = leafIndex;
    for (uint256 level = 0; level < treeDepth; ++level) {
      if ((index & 1) == 1 || index + 1 < levelSize) ++proofDepth;
      index >>= 1;
      levelSize = (levelSize + 1) >> 1;
    }

    siblings = new uint256[](proofDepth);
    index = leafIndex;
    levelSize = size;
    uint256 siblingIndex = 0;
    for (uint256 level = 0; level < treeDepth; ++level) {
      if ((index & 1) == 1) {
        siblings[siblingIndex] = nodes[level][index - 1];
        proofIndex |= uint256(1) << siblingIndex;
        ++siblingIndex;
      } else if (index + 1 < levelSize) {
        siblings[siblingIndex] = nodes[level][index + 1];
        ++siblingIndex;
      }
      index >>= 1;
      levelSize = (levelSize + 1) >> 1;
    }
  }

  function writePath(
    mapping(uint256 => mapping(uint256 => uint256)) storage nodes,
    uint256 index,
    uint256 node,
    uint256 levelSize,
    uint256 treeDepth
  ) internal returns (uint256) {
    for (uint256 level = 0; level < treeDepth; ++level) {
      nodes[level][index] = node;
      if (index & 1 == 1) {
        node = Poseidon.hash2([nodes[level][index - 1], node]);
      } else if (index + 1 < levelSize) {
        node = Poseidon.hash2([node, nodes[level][index + 1]]);
      }
      index >>= 1;
      levelSize = (levelSize + 1) >> 1;
    }
    nodes[treeDepth][0] = node;
    return node;
  }
}
