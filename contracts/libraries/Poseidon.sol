// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {PoseidonT3} from "poseidon-solidity/PoseidonT3.sol";
import {PoseidonT4} from "poseidon-solidity/PoseidonT4.sol";
import {PoseidonT5} from "poseidon-solidity/PoseidonT5.sol";
import {PoseidonT6} from "poseidon-solidity/PoseidonT6.sol";

interface IPoseidon {
  function hash(uint256[2] calldata inputs) external pure returns (uint256);
  function hash(uint256[3] calldata inputs) external pure returns (uint256);
  function hash(uint256[4] calldata inputs) external pure returns (uint256);
  function hash(uint256[5] calldata inputs) external pure returns (uint256);
}

/// @dev Call each linked implementation via STATICCALL so its assembly RETURN
/// exits a read-only call frame with no access to the caller's storage.
library Poseidon {
  function hash2(uint256[2] memory inputs) internal pure returns (uint256) {
    return IPoseidon(address(PoseidonT3)).hash(inputs);
  }

  function hash3(uint256[3] memory inputs) internal pure returns (uint256) {
    return IPoseidon(address(PoseidonT4)).hash(inputs);
  }

  function hash4(uint256[4] memory inputs) internal pure returns (uint256) {
    return IPoseidon(address(PoseidonT5)).hash(inputs);
  }

  function hash5(uint256[5] memory inputs) internal pure returns (uint256) {
    return IPoseidon(address(PoseidonT6)).hash(inputs);
  }
}
