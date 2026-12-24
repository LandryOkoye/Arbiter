// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.30;

import {Script, console2} from "forge-std/Script.sol";
import {ArbiterDestRouter} from "../src/ArbiterDestRouter.sol";
import {SolverSettlementRouter} from "../src/SolverSettlementRouter.sol";
import {AxelarGmpBridgeAdapter} from "../src/bridges/AxelarGmpBridgeAdapter.sol";
import {MockRwaSwapAdapter} from "../src/adapters/MockRwaSwapAdapter.sol";
import {ParityGuard} from "../src/libraries/ParityGuard.sol";

/// @notice Deploy Arbiter EVM M1 contracts to Base Sepolia.
/// Defaults match verified Axelar GMP Base Sepolia testnet addresses.
contract DeployBaseSepolia is Script {
    address constant DEFAULT_AXELAR_GATEWAY = 0x5A4fA5187BddD93097dE4F6062a2E96C82Ea2d61;
    address constant DEFAULT_AXELAR_GAS_SERVICE = 0xeE1d04E4F9F9AdEB7be7d6996f4A726773460A87;

    function run() external {
        uint256 pk = vm.envUint("AGENT_EVM_PRIVATE_KEY");
        address deployer = vm.addr(pk);
        string memory sorobanChain = vm.envOr("AXELAR_STELLAR_CHAIN_NAME", string("stellar-2026-q1-2"));
        string memory sorobanReceiver = vm.envOr("SOROBAN_MESSAGING_ADAPTER_ID", string(""));

        ParityGuard.ParityConfig memory parity = ParityGuard.ParityConfig({
            paused: false,
            perTxCap7d: 50_000_000_000, // 5,000 USDC (7d)
            rollingWindowCap7d: 250_000_000_000, // 25,000 USDC / day (7d)
            rollingWindowSec: 86_400
        });

        vm.startBroadcast(pk);

        AxelarGmpBridgeAdapter bridge = new AxelarGmpBridgeAdapter(
            deployer, DEFAULT_AXELAR_GATEWAY, DEFAULT_AXELAR_GAS_SERVICE, sorobanChain, sorobanReceiver
        );
        ArbiterDestRouter destRouter = new ArbiterDestRouter(deployer, "base-sepolia", address(bridge), parity);
        SolverSettlementRouter solverRouter =
            new SolverSettlementRouter(deployer, "base-sepolia", address(bridge), parity);
        MockRwaSwapAdapter mockSwap = new MockRwaSwapAdapter(deployer);

        bridge.setAllowedRouter(address(destRouter), true);
        bridge.setAllowedRouter(address(solverRouter), true);
        destRouter.setAllowedCaller(deployer, true);
        destRouter.setAllowedVenue(address(mockSwap), true);
        solverRouter.setAllowedSolver(deployer, true);

        vm.stopBroadcast();

        console2.log("AxelarGmpBridgeAdapter:", address(bridge));
        console2.log("ArbiterDestRouter:", address(destRouter));
        console2.log("SolverSettlementRouter:", address(solverRouter));
        console2.log("MockRwaSwapAdapter:", address(mockSwap));
    }
}
