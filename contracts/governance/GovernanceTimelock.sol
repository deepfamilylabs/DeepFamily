// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import "@openzeppelin/contracts/governance/TimelockController.sol";
import "@openzeppelin/contracts/access/AccessControl.sol";
import "@openzeppelin/contracts/access/IAccessControl.sol";
import "@openzeppelin/contracts/access/extensions/AccessControlEnumerable.sol";
import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

/// @dev All role changes, including renunciation, must go through a delayed self-call.
contract GovernanceTimelock is TimelockController, AccessControlEnumerable {
  using SafeERC20 for IERC20;

  error InvalidGovernanceDelay();
  error InvalidGovernanceMultisig();
  error InvalidTreasuryToken();
  error InvalidTreasuryRecipient();

  event ERC20Swept(address indexed token, address indexed recipient, uint256 amount);

  constructor(
    uint256 minDelay,
    address multisig
  ) TimelockController(minDelay, _singleton(multisig), _singleton(multisig), address(0)) {
    if (minDelay == 0) revert InvalidGovernanceDelay();
    if (multisig == address(0)) revert InvalidGovernanceMultisig();
  }

  function grantRole(bytes32 role, address account) public override(AccessControl, IAccessControl) {
    if (msg.sender != address(this)) revert TimelockUnauthorizedCaller(msg.sender);
    super.grantRole(role, account);
  }

  function revokeRole(
    bytes32 role,
    address account
  ) public override(AccessControl, IAccessControl) {
    if (msg.sender != address(this)) revert TimelockUnauthorizedCaller(msg.sender);
    super.revokeRole(role, account);
  }

  function renounceRole(
    bytes32 role,
    address callerConfirmation
  ) public override(AccessControl, IAccessControl) {
    if (msg.sender != address(this)) revert TimelockUnauthorizedCaller(msg.sender);
    super.renounceRole(role, callerConfirmation);
  }

  function updateDelay(uint256 newDelay) public override {
    if (newDelay == 0) revert InvalidGovernanceDelay();
    super.updateDelay(newDelay);
  }

  /// @notice Sweeps the full balance, including tokens received during the delay.
  function sweepERC20(address token, address recipient) external returns (uint256 amount) {
    if (msg.sender != address(this)) revert TimelockUnauthorizedCaller(msg.sender);
    if (token == address(0) || token.code.length == 0) revert InvalidTreasuryToken();
    if (recipient == address(0)) revert InvalidTreasuryRecipient();

    IERC20 tokenContract = IERC20(token);
    amount = tokenContract.balanceOf(address(this));
    tokenContract.safeTransfer(recipient, amount);
    emit ERC20Swept(token, recipient, amount);
  }

  function supportsInterface(
    bytes4 interfaceId
  ) public view override(TimelockController, AccessControlEnumerable) returns (bool) {
    return super.supportsInterface(interfaceId);
  }

  function _grantRole(
    bytes32 role,
    address account
  ) internal override(AccessControl, AccessControlEnumerable) returns (bool) {
    return super._grantRole(role, account);
  }

  function _revokeRole(
    bytes32 role,
    address account
  ) internal override(AccessControl, AccessControlEnumerable) returns (bool) {
    return super._revokeRole(role, account);
  }

  function _singleton(address account) private pure returns (address[] memory accounts) {
    accounts = new address[](1);
    accounts[0] = account;
  }
}
