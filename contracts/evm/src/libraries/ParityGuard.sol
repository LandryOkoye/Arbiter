// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.30;

/// @title ParityGuard
/// @notice Dual-side parity config & access/reentrancy guard mirrored with Soroban `arbiter-common`.
///         Ensures outbound Soroban legs and inbound EVM fills share identical pause/cap semantics.
abstract contract ParityGuard {
    struct ParityConfig {
        bool paused;
        uint256 perTxCap7d;
        uint256 rollingWindowCap7d;
        uint64 rollingWindowSec;
    }

    struct RateWindowState {
        uint64 windowStartSec;
        uint256 spent7d;
    }

    address public owner;
    address public pendingOwner;
    ParityConfig public parity;
    RateWindowState public rateWindow;
    mapping(address => bool) public pausedAssets;

    uint256 private _lockStatus = 1;

    error Unauthorized();
    error Paused();
    error AssetPaused(address asset);
    error RateLimitExceeded();
    error InvalidAmount();
    error Reentrancy();
    error ZeroAddress();

    event OwnershipTransferStarted(address indexed currentOwner, address indexed pendingOwner);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);
    event ParityUpdated(bool paused, uint256 perTxCap7d, uint256 rollingWindowCap7d, uint64 rollingWindowSec);
    event AssetPauseUpdated(address indexed asset, bool paused);

    modifier onlyOwner() {
        if (msg.sender != owner) revert Unauthorized();
        _;
    }

    modifier nonReentrant() {
        if (_lockStatus == 2) revert Reentrancy();
        _lockStatus = 2;
        _;
        _lockStatus = 1;
    }

    constructor(address initialOwner, ParityConfig memory initialParity) {
        if (initialOwner == address(0)) revert ZeroAddress();
        owner = initialOwner;
        parity = initialParity;
        rateWindow.windowStartSec = uint64(block.timestamp);
    }

    function transferOwnership(address newOwner) external onlyOwner {
        if (newOwner == address(0)) revert ZeroAddress();
        pendingOwner = newOwner;
        emit OwnershipTransferStarted(owner, newOwner);
    }

    function acceptOwnership() external {
        if (msg.sender != pendingOwner) revert Unauthorized();
        emit OwnershipTransferred(owner, pendingOwner);
        owner = pendingOwner;
        pendingOwner = address(0);
    }

    function setParity(ParityConfig calldata nextParity) external onlyOwner {
        parity = nextParity;
        emit ParityUpdated(
            nextParity.paused, nextParity.perTxCap7d, nextParity.rollingWindowCap7d, nextParity.rollingWindowSec
        );
    }

    function setAssetPaused(address asset, bool isPaused) external onlyOwner {
        pausedAssets[asset] = isPaused;
        emit AssetPauseUpdated(asset, isPaused);
    }

    function _checkAndConsumeRateLimit(address assetIn, address assetOut, uint256 amount7d) internal {
        ParityConfig memory cfg = parity;
        if (cfg.paused) revert Paused();
        if (pausedAssets[assetIn]) revert AssetPaused(assetIn);
        if (pausedAssets[assetOut]) revert AssetPaused(assetOut);
        if (amount7d == 0) revert InvalidAmount();
        if (cfg.perTxCap7d > 0 && amount7d > cfg.perTxCap7d) revert RateLimitExceeded();

        RateWindowState memory rw = rateWindow;
        uint64 nowSec = uint64(block.timestamp);
        if (cfg.rollingWindowSec > 0 && nowSec - rw.windowStartSec >= cfg.rollingWindowSec) {
            rw.windowStartSec = nowSec;
            rw.spent7d = 0;
        }
        uint256 nextSpent = rw.spent7d + amount7d;
        if (cfg.rollingWindowCap7d > 0 && nextSpent > cfg.rollingWindowCap7d) {
            revert RateLimitExceeded();
        }
        rw.spent7d = nextSpent;
        rateWindow = rw;
    }
}
