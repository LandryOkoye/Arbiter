// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.30;

import {Script, console2} from "forge-std/Script.sol";
import {ArbiterDestRouter} from "../src/ArbiterDestRouter.sol";
import {SolverSettlementRouter} from "../src/SolverSettlementRouter.sol";
import {AxelarGmpBridgeAdapter} from "../src/bridges/AxelarGmpBridgeAdapter.sol";
import {MockRwaSwapAdapter} from "../src/adapters/MockRwaSwapAdapter.sol";
import {MockERC20} from "../src/mocks/MockERC20.sol";
import {ParityGuard} from "../src/libraries/ParityGuard.sol";

/// @notice Deploys mock bAAPL on Base Sepolia, redeploys ArbiterDestRouter &
///         SolverSettlementRouter with `srcRouter = address(messageBridge)` parity,
///         re-wires the existing AxelarGmpBridgeAdapter & MockRwaSwapAdapter, and
///         revokes superseded routers.
contract SetupMockRwaAndRouters is Script {
    // 1 USDC (1e6) -> 0.005 bAAPL (5e15) at $200/share -> rate = 5e15 * 1e18 / 1e6 = 5e27
    uint256 constant BAAPL_RATE_WAD = 5e27;
    uint256 constant SWAP_LIQUIDITY = 10_000e18;
    uint256 constant SOLVER_INVENTORY = 1_000e18;

    function run() external {
        uint256 pk = vm.envUint("AGENT_EVM_PRIVATE_KEY");
        address deployer = vm.addr(pk);

        address bridgeAddr = vm.envAddress("EVM_AXELAR_BRIDGE_ADDRESS");
        address mockSwapAddr = vm.envAddress("EVM_MOCK_SWAP_ADAPTER_ADDRESS");
        address usdcAddr = vm.envAddress("BASE_SEPOLIA_USDC_ADDRESS");
        address oldDestRouter = vm.envOr("OLD_ARB_DEST_ROUTER", address(0));
        address oldSolverRouter = vm.envOr("OLD_SOLVER_ROUTER", address(0));

        // Exact parity with Soroban `intent-escrow` (5,000 USDC/tx, 25,000 USDC/24h, unpaused).
        ParityGuard.ParityConfig memory parity = ParityGuard.ParityConfig({
            paused: false,
            perTxCap7d: 50_000_000_000,
            rollingWindowCap7d: 250_000_000_000,
            rollingWindowSec: 86_400
        });

        vm.startBroadcast(pk);

        MockERC20 baapl = new MockERC20("Backed Apple", "bAAPL", 18);
        ArbiterDestRouter destRouter = new ArbiterDestRouter(deployer, "base-sepolia", bridgeAddr, parity);
        SolverSettlementRouter solverRouter =
            new SolverSettlementRouter(deployer, "base-sepolia", bridgeAddr, parity);

        AxelarGmpBridgeAdapter bridge = AxelarGmpBridgeAdapter(bridgeAddr);
        bridge.setAllowedRouter(address(destRouter), true);
        bridge.setAllowedRouter(address(solverRouter), true);
        if (oldDestRouter != address(0)) {
            bridge.setAllowedRouter(oldDestRouter, false);
        }
        if (oldSolverRouter != address(0)) {
            bridge.setAllowedRouter(oldSolverRouter, false);
        }

        destRouter.setAllowedCaller(deployer, true);
        destRouter.setAllowedVenue(mockSwapAddr, true);
        destRouter.setTokenDecimals(address(baapl), 18);

        solverRouter.setAllowedSolver(deployer, true);
        solverRouter.setTokenDecimals(address(baapl), 18);

        MockRwaSwapAdapter mockSwap = MockRwaSwapAdapter(mockSwapAddr);
        mockSwap.setRate(usdcAddr, address(baapl), BAAPL_RATE_WAD);
        baapl.mint(mockSwapAddr, SWAP_LIQUIDITY);
        baapl.mint(deployer, SOLVER_INVENTORY);

        vm.stopBroadcast();

        console2.log("MockERC20 bAAPL:", address(baapl));
        console2.log("ArbiterDestRouter:", address(destRouter));
        console2.log("SolverSettlementRouter:", address(solverRouter));
    }
}
