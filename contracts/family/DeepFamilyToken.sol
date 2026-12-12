// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import "@openzeppelin/contracts/token/ERC20/extensions/ERC20Burnable.sol";
import "@openzeppelin/contracts/access/Ownable.sol";

interface IDeepFamilyTokenBinding {
  // solhint-disable-next-line func-name-mixedcase
  function DEEP_FAMILY_TOKEN_CONTRACT() external view returns (address);
}

contract DeepFamilyToken is ERC20Burnable, Ownable {
  uint256 public constant MAX_SUPPLY = 100_000_000_000e18;
  uint256 public constant INITIAL_REWARD = 113_777e18;
  uint256 public constant FIXED_LENGTH = 100_000_000;

  address public deepFamilyContract;
  bool private initialized;
  /// @dev Only additions with a nonzero reward count toward halving.
  uint256 public totalAdditions;
  uint256 public recentReward;

  event MiningReward(address indexed miner, uint256 reward, uint256 totalAdditions);
  event DeepFamilyContractInitialized(address indexed deepFamilyContract);

  error OnlyDeepFamilyContract();
  error ZeroAddress();
  error AlreadyInitialized();
  error NotInitialized();
  error InvalidDeepFamilyContract();
  error InvalidTokenBinding();
  error InvalidRecordCount();

  modifier onlyDeepFamilyContract() {
    if (!initialized) revert NotInitialized();
    if (msg.sender != deepFamilyContract) revert OnlyDeepFamilyContract();
    _;
  }

  constructor() ERC20("DeepFamily", "DEEP") Ownable(msg.sender) {}

  function initialize(address _deepFamilyContract) external {
    if (initialized) revert AlreadyInitialized();
    _checkOwner();
    if (_deepFamilyContract == address(0)) revert ZeroAddress();
    if (_deepFamilyContract.code.length == 0) revert InvalidDeepFamilyContract();

    address configuredToken;
    try IDeepFamilyTokenBinding(_deepFamilyContract).DEEP_FAMILY_TOKEN_CONTRACT() returns (
      address tokenAddress
    ) {
      configuredToken = tokenAddress;
    } catch {
      revert InvalidDeepFamilyContract();
    }
    if (configuredToken != address(this)) revert InvalidTokenBinding();

    deepFamilyContract = _deepFamilyContract;
    initialized = true;

    // The deployer has no authority after the two contracts bind to each other.
    _transferOwnership(address(0));

    emit DeepFamilyContractInitialized(_deepFamilyContract);
  }

  function mint(address miner) external onlyDeepFamilyContract returns (uint256 reward) {
    if (miner == address(0)) revert ZeroAddress();

    uint256 supply = totalSupply();
    if (supply >= MAX_SUPPLY) {
      recentReward = 0;
      return 0;
    }

    uint256 nextIndex = totalAdditions + 1;
    reward = getReward(nextIndex);

    if (reward == 0) {
      recentReward = 0;
      return 0;
    }

    uint256 remaining = MAX_SUPPLY - supply;
    if (reward > remaining) {
      reward = remaining;
    }

    totalAdditions = nextIndex;
    _mint(miner, reward);
    recentReward = reward;

    emit MiningReward(miner, reward, nextIndex);

    return reward;
  }

  /// @notice Scheduled reward for a one-based record number, before the supply cap.
  function getReward(uint256 recordCount) public pure returns (uint256) {
    if (recordCount == 0) revert InvalidRecordCount();

    uint256 countLeft = recordCount;
    uint256 len = 1;

    for (uint256 i = 0; i < 8; i++) {
      if (countLeft <= len) return INITIAL_REWARD >> i;
      countLeft -= len;
      len *= 10;
    }

    return INITIAL_REWARD >> (8 + (countLeft - 1) / FIXED_LENGTH);
  }
}
