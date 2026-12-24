// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.30;

import {IMessageBridge} from "../interfaces/IMessageBridge.sol";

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
/// @notice M1 cross-chain messaging adapter sending canonical FillProofs from Base Sepolia
///         to Soroban `messaging-adapter` via Axelar GMP (free testnet faucets).
contract AxelarGmpBridgeAdapter is IMessageBridge {
    address public owner;
    IAxelarGateway public immutable gateway;
    IAxelarGasService public immutable gasService;
    string public sorobanChainName;
    string public sorobanReceiverContract;
    mapping(address => bool) public allowedRouters;

    error Unauthorized();
    error RouterNotAllowed();
    error ZeroAddress();

    event AllowedRouterUpdated(address indexed router, bool allowed);
    event SorobanTargetUpdated(string chainName, string receiverContract);
    event FillProofDispatched(
        bytes32 indexed intentId, bytes32 indexed messageId, string destinationChain, uint256 normalizedOut7d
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

        bytes memory payload = abi.encode(proof);
        messageId = keccak256(abi.encode(block.chainid, proof.intentId, proof.nonce, proof.payloadHash));

        if (msg.value > 0) {
            gasService.payNativeGasForContractCall{value: msg.value}(
                address(this), sorobanChainName, sorobanReceiverContract, payload, tx.origin
            );
        }
        gateway.callContract(sorobanChainName, sorobanReceiverContract, payload);

        emit FillProofDispatched(proof.intentId, messageId, sorobanChainName, proof.normalizedOut7d);
    }
}
