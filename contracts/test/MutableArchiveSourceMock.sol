// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

contract MutableArchiveSourceMock {
  address public archive;
  function setArchive(address candidate) external {
    archive = candidate;
  }
}
