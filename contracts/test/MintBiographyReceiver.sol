// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Address} from "@openzeppelin/contracts/utils/Address.sol";
import {IERC721Receiver} from "@openzeppelin/contracts/token/ERC721/IERC721Receiver.sol";
import {IDeepFamilyArchive} from "../interfaces/IDeepFamilyArchive.sol";

contract MintBiographyReceiver is IERC721Receiver {
  error ReceiptRejected();

  IDeepFamilyArchive private immutable ARCHIVE;
  bool public rejectReceipt;
  uint64 public recordsAtReceipt;
  address public authorAtReceipt;

  constructor(address archive) {
    ARCHIVE = IDeepFamilyArchive(archive);
  }

  function setRejectReceipt(bool reject) external {
    rejectReceipt = reject;
  }

  function execute(address target, bytes calldata data) external returns (bytes memory) {
    return Address.functionCall(target, data);
  }

  function onERC721Received(
    address,
    address,
    uint256 tokenId,
    bytes calldata
  ) external returns (bytes4) {
    if (rejectReceipt) revert ReceiptRejected();
    IDeepFamilyArchive.StoryState memory state = ARCHIVE.storyState(tokenId);
    recordsAtReceipt = state.totalRecords;
    authorAtReceipt = ARCHIVE.storyRecordRef(tokenId, 0).author;
    // A receiver can immediately use the owner interface; the initial head must already exist.
    ARCHIVE.sealStory(tokenId, state.totalRecords, state.recordsHead);
    return IERC721Receiver.onERC721Received.selector;
  }
}
