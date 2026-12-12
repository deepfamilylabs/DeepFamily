// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

contract ArchiveData {
  constructor(bytes memory data) {
    bytes memory runtime = bytes.concat(hex"00", data);
    assembly ("memory-safe") {
      return(add(runtime, 0x20), mload(runtime))
    }
  }
}
