// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.30;

import {IMessageBridge} from "./interfaces/IMessageBridge.sol";
import {ISwapAdapter} from "./interfaces/ISwapAdapter.sol";
import {DecimalNorm} from "./libraries/DecimalNorm.sol";
import {ParityGuard} from "./libraries/ParityGuard.sol";
import {SafeERC20Lite} from "./libraries/SafeERC20Lite.sol";

/// @title ArbiterDestRouter
/// @notice Gear B lightweight destination router on Base Sepolia / EVM L2s.
///         Accepts USDC/USDT0 (6d), executes swaps via allowlisted local DEX/RFQ adapters,
///         normalizes output to Stellar 7 decimals with explicit dust tracking, and dispatches
///         a canonical FillProof back to Soroban via IMessageBridge (Axelar GMP in M1).
contract ArbiterDestRouter is ParityGuard {
    using SafeERC20Lite for address;

    string public chainName;
    IMessageBridge public messageBridge;

    mapping(address => bool) public allowedCallers;
    mapping(address => bool) public allowedVenues;
    mapping(address => uint8) public tokenDecimals;
    mapping(bytes32 => bool) public processedIntents;
    uint64 public proofNonce;

    error CallerNotAllowed();
    error VenueNotAllowed();
    error IntentAlreadyProcessed(bytes32 intentId);
    error DeadlineExpired();
    error SlippageExceeded(uint256 amountOut, uint256 minOut);
    error TokenDecimalsNotSet(address token);

    event CallerUpdated(address indexed caller, bool allowed);
    event VenueUpdated(address indexed venue, bool allowed);
    event TokenDecimalsUpdated(address indexed token, uint8 decimals);
    event MessageBridgeUpdated(address indexed bridge);
    event FillExecuted(
        bytes32 indexed intentId,
        address indexed recipient,
        address tokenIn,
        address tokenOut,
        uint256 amountIn6d,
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

    function setAllowedCaller(address caller, bool allowed) external onlyOwner {
        allowedCallers[caller] = allowed;
        emit CallerUpdated(caller, allowed);
    }

    function setAllowedVenue(address venue, bool allowed) external onlyOwner {
        allowedVenues[venue] = allowed;
        emit VenueUpdated(venue, allowed);
    }

    function setTokenDecimals(address token, uint8 decimals_) external onlyOwner {
        tokenDecimals[token] = decimals_;
        emit TokenDecimalsUpdated(token, decimals_);
    }

    function setMessageBridge(address nextBridge) external onlyOwner {
        if (nextBridge == address(0)) revert ZeroAddress();
        messageBridge = IMessageBridge(nextBridge);
        emit MessageBridgeUpdated(nextBridge);
    }

    struct SwapAndProveParams {
        bytes32 intentId;
        address tokenIn;
        uint256 amountIn6d;
        address tokenOut;
        uint256 minOutRaw;
        address recipient;
        address venueAdapter;
        bytes swapData;
        uint64 deadlineSec;
        uint256 feePaid7d;
    }

    function executeSwapAndProve(SwapAndProveParams calldata p)
        external
        payable
        nonReentrant
        returns (uint256 amountOutRaw, uint256 normalizedOut7d, uint256 dustRaw)
    {
        if (!allowedCallers[msg.sender]) revert CallerNotAllowed();
        if (!allowedVenues[p.venueAdapter]) revert VenueNotAllowed();
        if (processedIntents[p.intentId]) revert IntentAlreadyProcessed(p.intentId);
        if (block.timestamp > p.deadlineSec) revert DeadlineExpired();
        if (p.recipient == address(0)) revert ZeroAddress();

        uint8 outDec = tokenDecimals[p.tokenOut];
        if (outDec == 0) revert TokenDecimalsNotSet(p.tokenOut);

        (uint256 amountIn7d,) = DecimalNorm.normalize6To7(p.amountIn6d);
        _checkAndConsumeRateLimit(p.tokenIn, p.tokenOut, amountIn7d);

        processedIntents[p.intentId] = true;

        p.tokenIn.safeTransferFrom(msg.sender, address(this), p.amountIn6d);
        p.tokenIn.safeApprove(p.venueAdapter, p.amountIn6d);

        amountOutRaw = ISwapAdapter(p.venueAdapter).swap(
            p.tokenIn, p.amountIn6d, p.tokenOut, p.minOutRaw, p.recipient, p.swapData
        );
        if (amountOutRaw < p.minOutRaw) revert SlippageExceeded(amountOutRaw, p.minOutRaw);

        // Reset leftover approval for safety.
        p.tokenIn.safeApprove(p.venueAdapter, 0);

        (normalizedOut7d, dustRaw) = DecimalNorm.normalize(amountOutRaw, outDec, 7);

        uint64 nonce = ++proofNonce;
        bytes32 payloadHash = keccak256(
            abi.encode(p.intentId, chainName, address(this), p.tokenOut, p.amountIn6d, amountOutRaw, normalizedOut7d, nonce)
        );

        IMessageBridge.FillProof memory proof = IMessageBridge.FillProof({
            intentId: p.intentId,
            destChain: chainName,
            // Match the canonical bridge sender allowlisted on Soroban `messaging-adapter`.
            srcRouter: address(messageBridge),
            tokenOut: p.tokenOut,
            amountIn6d: p.amountIn6d,
            amountOutRaw: amountOutRaw,
            normalizedOut7d: normalizedOut7d,
            dustRaw: dustRaw,
            solver: msg.sender,
            feePaid7d: p.feePaid7d,
            filledAtSec: uint64(block.timestamp),
            nonce: nonce,
            payloadHash: payloadHash
        });

        messageBridge.sendFillProof{value: msg.value}(proof);

        emit FillExecuted(
            p.intentId,
            p.recipient,
            p.tokenIn,
            p.tokenOut,
            p.amountIn6d,
            amountOutRaw,
            normalizedOut7d,
            dustRaw,
            payloadHash
        );
    }
}
