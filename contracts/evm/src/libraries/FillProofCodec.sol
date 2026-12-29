// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.30;

import {IMessageBridge} from "../interfaces/IMessageBridge.sol";

/// @title FillProofCodec
/// @notice Canonical 244-byte FillProof encoding shared byte-for-byte with
///         Soroban `arbiter-common::proof`.
library FillProofCodec {
    uint256 internal constant PAYLOAD_LENGTH = 244;
    bytes4 internal constant MAGIC = 0x41524231; // ASCII "ARB1"

    error InvalidChain();
    error InvalidAddress();

    function encode(IMessageBridge.FillProof memory p) internal pure returns (bytes memory) {
        if (p.chain == bytes32(0)) revert InvalidChain();
        if (
            p.router == address(0) || p.tokenOut == address(0) || p.recipient == address(0)
                || p.filler == address(0)
        ) revert InvalidAddress();

        return abi.encodePacked(
            MAGIC,
            p.intentId,
            p.chain,
            bytes32(uint256(uint160(p.router))),
            bytes32(uint256(uint160(p.tokenOut))),
            bytes32(uint256(uint160(p.recipient))),
            bytes32(uint256(uint160(p.filler))),
            bytes16(p.amountIn6d),
            bytes16(p.amountOutRaw),
            bytes8(p.filledAtSec),
            bytes8(p.nonce)
        );
    }

    function payloadHash(IMessageBridge.FillProof memory p) internal pure returns (bytes32) {
        return keccak256(encode(p));
    }
}
