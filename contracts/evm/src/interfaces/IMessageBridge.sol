// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.30;

/// @title IMessageBridge
/// @notice Pluggable cross-chain messaging interface returning canonical FillProofs to Soroban.
///         M1 implements Axelar GMP; LayerZero V2 / VIA Labs plug in without changing routers.
interface IMessageBridge {
    struct FillProof {
        bytes32 intentId;
        string destChain;
        address srcRouter;
        address tokenOut;
        uint256 amountIn6d;
        uint256 amountOutRaw;
        uint256 normalizedOut7d;
        uint256 dustRaw;
        address solver;
        uint256 feePaid7d;
        uint64 filledAtSec;
        uint64 nonce;
        bytes32 payloadHash;
    }

    function sendFillProof(FillProof calldata proof) external payable returns (bytes32 messageId);
}
