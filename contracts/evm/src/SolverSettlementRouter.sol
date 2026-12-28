// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.30;

import {IMessageBridge} from "./interfaces/IMessageBridge.sol";
import {DecimalNorm} from "./libraries/DecimalNorm.sol";
import {ParityGuard} from "./libraries/ParityGuard.sol";
import {SafeERC20Lite} from "./libraries/SafeERC20Lite.sol";

/// @title SolverSettlementRouter
/// @notice Gear A fast-path router enabling competing solvers/market makers to fill
///         tokenized asset orders directly out of their own destination inventory and
///         return a canonical FillProof to Soroban to unlock escrowed USDC.
contract SolverSettlementRouter is ParityGuard {
    using SafeERC20Lite for address;

    string public chainName;
    IMessageBridge public messageBridge;

    mapping(address => bool) public allowedSolvers;
    mapping(address => uint8) public tokenDecimals;
    mapping(bytes32 => bool) public processedIntents;
    uint64 public proofNonce;

    error SolverNotAllowed();
    error IntentAlreadyProcessed(bytes32 intentId);
    error DeadlineExpired();
    error SlippageExceeded(uint256 amountOut, uint256 minOut);
    error TokenDecimalsNotSet(address token);

    event SolverUpdated(address indexed solver, bool allowed);
    event TokenDecimalsUpdated(address indexed token, uint8 decimals);
    event SolverFillExecuted(
        bytes32 indexed intentId,
        address indexed solver,
        address indexed recipient,
        address tokenOut,
        uint256 amountOutRaw,
        uint256 normalizedOut7d,
        uint256 dustRaw,
        bytes32 payloadHash
    );

    constructor(
        address initialOwner,
        string memory chainName_,
        address messageBridge_,
        ParityConfig memory initialParity
    ) ParityGuard(initialOwner, initialParity) {
        if (messageBridge_ == address(0)) revert ZeroAddress();
        chainName = chainName_;
        messageBridge = IMessageBridge(messageBridge_);
    }

    function setAllowedSolver(address solver, bool allowed) external onlyOwner {
        allowedSolvers[solver] = allowed;
        emit SolverUpdated(solver, allowed);
    }

    function setTokenDecimals(address token, uint8 decimals_) external onlyOwner {
        tokenDecimals[token] = decimals_;
        emit TokenDecimalsUpdated(token, decimals_);
    }

    struct SolverFillParams {
        bytes32 intentId;
        address recipient;
        address tokenOut;
        uint256 amountIn6d;
        uint256 amountOutRaw;
        uint256 minOutRaw;
        uint64 deadlineSec;
        uint256 feePaid7d;
    }

    function fillIntent(SolverFillParams calldata p)
        external
        payable
        nonReentrant
        returns (uint256 normalizedOut7d, uint256 dustRaw)
    {
        if (!allowedSolvers[msg.sender]) revert SolverNotAllowed();
        if (processedIntents[p.intentId]) revert IntentAlreadyProcessed(p.intentId);
        if (block.timestamp > p.deadlineSec) revert DeadlineExpired();
        if (p.recipient == address(0)) revert ZeroAddress();
        if (p.amountOutRaw < p.minOutRaw) revert SlippageExceeded(p.amountOutRaw, p.minOutRaw);

        uint8 outDec = tokenDecimals[p.tokenOut];
        if (outDec == 0) revert TokenDecimalsNotSet(p.tokenOut);

        (uint256 amountIn7d,) = DecimalNorm.normalize6To7(p.amountIn6d);
        _checkAndConsumeRateLimit(p.tokenOut, p.tokenOut, amountIn7d);

        processedIntents[p.intentId] = true;

        p.tokenOut.safeTransferFrom(msg.sender, p.recipient, p.amountOutRaw);
        (normalizedOut7d, dustRaw) = DecimalNorm.normalize(p.amountOutRaw, outDec, 7);

        uint64 nonce = ++proofNonce;
        bytes32 payloadHash = keccak256(
            abi.encode(p.intentId, chainName, address(this), p.tokenOut, p.amountIn6d, p.amountOutRaw, normalizedOut7d, nonce)
        );

        messageBridge.sendFillProof{value: msg.value}(
            IMessageBridge.FillProof({
                intentId: p.intentId,
                destChain: chainName,
                // Match the canonical bridge sender allowlisted on Soroban `messaging-adapter`.
                srcRouter: address(messageBridge),
                tokenOut: p.tokenOut,
                amountIn6d: p.amountIn6d,
                amountOutRaw: p.amountOutRaw,
                normalizedOut7d: normalizedOut7d,
                dustRaw: dustRaw,
                solver: msg.sender,
                feePaid7d: p.feePaid7d,
                filledAtSec: uint64(block.timestamp),
                nonce: nonce,
                payloadHash: payloadHash
            })
        );

        emit SolverFillExecuted(
            p.intentId, msg.sender, p.recipient, p.tokenOut, p.amountOutRaw, normalizedOut7d, dustRaw, payloadHash
        );
    }
}
