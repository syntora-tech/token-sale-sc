// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/**
 * @title MockERC20_6Decimals
 * @dev Mock ERC20 token with 6 decimals (like USDC/USDT) for testing
 */
contract MockERC20_6Decimals is ERC20 {
    /// @notice Number of decimals for this token (USDC/USDT standard)
    uint8 public constant TOKEN_DECIMALS = 6;
    
    /// @notice Standard ERC20 decimals
    uint8 private constant STANDARD_DECIMALS = 18;
    
    /// @notice Conversion factor from standard decimals to token decimals
    uint256 private constant DECIMALS_CONVERSION = 10 ** (STANDARD_DECIMALS - TOKEN_DECIMALS);

    constructor(
        string memory name,
        string memory symbol,
        uint256 initialSupply
    ) ERC20(name, symbol) {
        // Convert initial supply from STANDARD_DECIMALS to TOKEN_DECIMALS
        uint256 supply6Decimals = initialSupply / DECIMALS_CONVERSION;
        _mint(msg.sender, supply6Decimals);
    }

    function decimals() public pure override returns (uint8) {
        return TOKEN_DECIMALS;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

