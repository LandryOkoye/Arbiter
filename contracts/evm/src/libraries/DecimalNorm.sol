// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.30;

/// @title DecimalNorm
/// @notice Exact Solidity mirror of Soroban `arbiter-common::decimals`.
///         Canonical Stellar unit is 7 decimals. Always rounds down user outputs
///         and tracks exact remainder dust so cross-chain invariants never drift.
library DecimalNorm {
    uint256 internal constant SCALE_6_TO_7 = 10;
    uint256 internal constant SCALE_7_TO_18 = 1e11; // 10^11

    error DecimalOverflow();

    function normalize7To6(uint256 amount7d) internal pure returns (uint256 amount6d, uint256 dust7d) {
        amount6d = amount7d / SCALE_6_TO_7;
        dust7d = amount7d % SCALE_6_TO_7;
    }

    function normalize6To7(uint256 amount6d) internal pure returns (uint256 amount7d, uint256 dust) {
        amount7d = amount6d * SCALE_6_TO_7;
        dust = 0;
    }

    function normalize7To18(uint256 amount7d) internal pure returns (uint256 amount18d, uint256 dust) {
        amount18d = amount7d * SCALE_7_TO_18;
        dust = 0;
    }

    function normalize18To7(uint256 amount18d) internal pure returns (uint256 amount7d, uint256 dust18d) {
        amount7d = amount18d / SCALE_7_TO_18;
        dust18d = amount18d % SCALE_7_TO_18;
    }

    function normalize(uint256 amount, uint8 fromDec, uint8 toDec)
        internal
        pure
        returns (uint256 normalized, uint256 dust)
    {
        if (fromDec == toDec) {
            return (amount, 0);
        }
        if (toDec > fromDec) {
            uint256 factor = 10 ** uint256(toDec - fromDec);
            return (amount * factor, 0);
        }
        uint256 divisor = 10 ** uint256(fromDec - toDec);
        return (amount / divisor, amount % divisor);
    }
}
