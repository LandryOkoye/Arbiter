// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.30;

/// @title IMessageBridge
/// @notice Pluggable cross-chain messaging interface returning canonical 244-byte FillProofs to Soroban.
///         M1 implements Axelar GMP; LayerZero V2 / VIA Labs plug in without changing routers.
interface IMessageBridge {
    struct FillProof {
        bytes32 intentId;
        bytes32 chain;
        address router;
        address tokenOut;
        address recipient;
        address filler;
        uint128 amountIn6d;
        uint128 amountOutRaw;
        uint64 filledAtSec;
        uint64 nonce;
    }

    function sendFillProof(FillProof calldata proof) external payable returns (bytes32 messageId);
}
