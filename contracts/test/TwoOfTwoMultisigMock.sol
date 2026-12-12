// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

contract TwoOfTwoMultisigMock {
  error NotOwner();
  error AlreadyApproved();
  error TransactionAlreadyExecuted();
  error TransactionFailed();

  struct Transaction {
    address target;
    uint256 value;
    bytes data;
    uint8 approvals;
    bool executed;
  }

  mapping(address => bool) public isOwner;
  mapping(uint256 => mapping(address => bool)) public approvedBy;
  address[] private owners;
  Transaction[] private transactions;

  constructor(address ownerA, address ownerB) {
    isOwner[ownerA] = true;
    isOwner[ownerB] = true;
    owners.push(ownerA);
    owners.push(ownerB);
  }

  function submit(
    address target,
    uint256 value,
    bytes calldata data
  ) external returns (uint256 id) {
    if (!isOwner[msg.sender]) revert NotOwner();
    id = transactions.length;
    transactions.push(
      Transaction({target: target, value: value, data: data, approvals: 1, executed: false})
    );
    approvedBy[id][msg.sender] = true;
  }

  function approveAndExecute(uint256 id) external {
    if (!isOwner[msg.sender]) revert NotOwner();
    Transaction storage transaction = transactions[id];
    if (transaction.executed) revert TransactionAlreadyExecuted();
    if (approvedBy[id][msg.sender]) revert AlreadyApproved();

    approvedBy[id][msg.sender] = true;
    transaction.approvals += 1;
    if (transaction.approvals < 2) return;

    transaction.executed = true;
    (bool success, ) = transaction.target.call{value: transaction.value}(transaction.data);
    if (!success) revert TransactionFailed();
  }

  function transactionCount() external view returns (uint256) {
    return transactions.length;
  }

  function getThreshold() external pure returns (uint256) {
    return 2;
  }

  function getOwners() external view returns (address[] memory) {
    return owners;
  }

  // Mimic a timelock getter to test that this wallet still fails the ownership check.
  function getMinDelay() external pure returns (uint256) {
    return 3600;
  }

  receive() external payable {}
}
