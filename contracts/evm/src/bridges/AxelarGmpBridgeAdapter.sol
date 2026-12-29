// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.30;

import {IMessageBridge} from "../interfaces/IMessageBridge.sol";
import {FillProofCodec} from "../libraries/FillProofCodec.sol";

interface IAxelarGateway {
    function callContract(string calldata destinationChain, string calldata destinationContractAddress, bytes calldata payload)
        external;
}

interface IAxelarGasService {
    function payNativeGasForContractCall(
        address sender,
        string calldata destinationChain,
        string calldata destinationContractAddress,
        bytes calldata payload,
        address refundAddress
    ) external payable;
}

/// @title AxelarGmpBridgeAdapter
/// @notice M1 cross-chain messaging adapter sending canonical 244-byte FillProof payloads
///         from Base Sepolia to Soroban `messaging-adapter` via Axelar GMP.
contract AxelarGmpBridgeAdapter is IMessageBridge {
    address public owner;
    IAxelarGateway public immutable gateway;
    IAxelarGasService public immutable gasService;
    string public sorobanChainName;
    string public sorobanReceiverContract;
    mapping(address => bool) public allowedRouters;

    error Unauthorized();
    error RouterNotAllowed();
    error RouterMismatch();
    error ZeroAddress();

    event AllowedRouterUpdated(address indexed router, bool allowed);
    event SorobanTargetUpdated(string chainName, string receiverContract);
    event FillProofDispatched(
        bytes32 indexed intentId,
        bytes32 indexed messageId,
        string destinationChain,
        uint256 amountOutRaw,
        bytes32 payloadHash
    );

    constructor(
        address initialOwner,
        address gateway_,
        address gasService_,
        string memory sorobanChainName_,
        string memory sorobanReceiverContract_
    ) {
        if (initialOwner == address(0) || gateway_ == address(0) || gasService_ == address(0)) {
            revert ZeroAddress();
        }
        owner = initialOwner;
        gateway = IAxelarGateway(gateway_);
        gasService = IAxelarGasService(gasService_);
        sorobanChainName = sorobanChainName_;
        sorobanReceiverContract = sorobanReceiverContract_;
    }

    function setAllowedRouter(address router, bool allowed) external {
        if (msg.sender != owner) revert Unauthorized();
        allowedRouters[router] = allowed;
        emit AllowedRouterUpdated(router, allowed);
    }

    function setSorobanTarget(string calldata chainName_, string calldata receiverContract_) external {
        if (msg.sender != owner) revert Unauthorized();
        sorobanChainName = chainName_;
        sorobanReceiverContract = receiverContract_;
        emit SorobanTargetUpdated(chainName_, receiverContract_);
    }

    function sendFillProof(FillProof calldata proof) external payable override returns (bytes32 messageId) {
        if (!allowedRouters[msg.sender]) revert RouterNotAllowed();
        if (proof.router != msg.sender) revert RouterMismatch();

        bytes memory payload = FillProofCodec.encode(proof);
        bytes32 payloadHash = keccak256(payload);
        messageId = keccak256(abi.encode(block.chainid, proof.intentId, proof.nonce, payloadHash));

        if (msg.value > 0) {
            gasService.payNativeGasForContractCall{value: msg.value}(
                address(this), sorobanChainName, sorobanReceiverContract, payload, tx.origin
            );
        }
        gateway.callContract(sorobanChainName, sorobanReceiverContract, payload);

        emit FillProofDispatched(
            proof.intentId, messageId, sorobanChainName, uint256(proof.amountOutRaw), payloadHash
        );
    }
}
