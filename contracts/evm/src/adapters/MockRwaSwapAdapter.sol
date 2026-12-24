// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.30;

import {ISwapAdapter} from "../interfaces/ISwapAdapter.sol";
import {SafeERC20Lite} from "../libraries/SafeERC20Lite.sol";

/// @title MockRwaSwapAdapter
/// @notice Deterministic swap adapter for Foundry tests and Base Sepolia M1 dry-runs.
///         Uses pre-configured output rates scaled by 1e18 (swapData ignored unless overridden).
contract MockRwaSwapAdapter is ISwapAdapter {
    using SafeERC20Lite for address;

    address public owner;
    /// @notice Fixed rate: tokenOutRaw = (amountIn * rateWad[tokenIn][tokenOut]) / 1e18
    mapping(address => mapping(address => uint256)) public rateWad;

    error Unauthorized();
    error RateNotSet();
    error SlippageExceeded();

    event RateUpdated(address indexed tokenIn, address indexed tokenOut, uint256 rateWad);

    constructor(address initialOwner) {
        owner = initialOwner;
    }

    function setRate(address tokenIn, address tokenOut, uint256 rateWad_) external {
        if (msg.sender != owner) revert Unauthorized();
        rateWad[tokenIn][tokenOut] = rateWad_;
        emit RateUpdated(tokenIn, tokenOut, rateWad_);
    }

    function swap(
        address tokenIn,
        uint256 amountIn,
        address tokenOut,
        uint256 minOut,
        address recipient,
        bytes calldata
    ) external override returns (uint256 amountOut) {
        uint256 rate = rateWad[tokenIn][tokenOut];
        if (rate == 0) revert RateNotSet();

        tokenIn.safeTransferFrom(msg.sender, address(this), amountIn);
        amountOut = (amountIn * rate) / 1e18;
        if (amountOut < minOut) revert SlippageExceeded();
        tokenOut.safeTransfer(recipient, amountOut);
    }
}
