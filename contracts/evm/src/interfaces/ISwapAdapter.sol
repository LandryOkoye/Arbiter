// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.30;

/// @title ISwapAdapter
/// @notice Venue-agnostic destination swap adapter (Uniswap V3, RFQ, or testnet mock).
interface ISwapAdapter {
    function swap(
        address tokenIn,
        uint256 amountIn,
        address tokenOut,
        uint256 minOut,
        address recipient,
        bytes calldata swapData
    ) external returns (uint256 amountOut);
}
