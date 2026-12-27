// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.30;

import {Test} from "forge-std/Test.sol";
import {ArbiterDestRouter} from "../src/ArbiterDestRouter.sol";
import {SolverSettlementRouter} from "../src/SolverSettlementRouter.sol";
import {IMessageBridge} from "../src/interfaces/IMessageBridge.sol";
import {AxelarGmpBridgeAdapter, IAxelarGateway, IAxelarGasService} from "../src/bridges/AxelarGmpBridgeAdapter.sol";
import {MockRwaSwapAdapter} from "../src/adapters/MockRwaSwapAdapter.sol";
import {MockERC20} from "../src/mocks/MockERC20.sol";
import {DecimalNorm} from "../src/libraries/DecimalNorm.sol";
import {ParityGuard} from "../src/libraries/ParityGuard.sol";

contract MockAxelarGateway is IAxelarGateway {
    string public lastChain;
    string public lastContract;
    bytes public lastPayload;
    uint256 public calls;

    function callContract(string calldata destinationChain, string calldata destinationContractAddress, bytes calldata payload)
        external
    {
        lastChain = destinationChain;
        lastContract = destinationContractAddress;
        lastPayload = payload;
        calls++;
    }
}

contract MockAxelarGasService is IAxelarGasService {
    uint256 public totalPaid;

    function payNativeGasForContractCall(
        address,
        string calldata,
        string calldata,
        bytes calldata,
        address
    ) external payable {
        totalPaid += msg.value;
    }
}

contract ArbiterEvmTest is Test {
    address owner = address(this);
    address executor = address(0xE1);
    address solver = address(0x51);
    address user = address(0xB1);

    MockERC20 usdc;
    MockERC20 baapl;
    MockAxelarGateway gateway;
    MockAxelarGasService gasService;
    AxelarGmpBridgeAdapter bridge;
    MockRwaSwapAdapter swapAdapter;
    ArbiterDestRouter destRouter;
    SolverSettlementRouter solverRouter;

    function setUp() public {
        vm.warp(10_000);

        usdc = new MockERC20("USD Coin", "USDC", 6);
        baapl = new MockERC20("Backed Apple", "bAAPL", 18);
        gateway = new MockAxelarGateway();
        gasService = new MockAxelarGasService();

        bridge = new AxelarGmpBridgeAdapter(
            owner, address(gateway), address(gasService), "stellar-2026-q1-2", "CMESSAGEADAPTERTEST"
        );
        swapAdapter = new MockRwaSwapAdapter(owner);

        ParityGuard.ParityConfig memory parity = ParityGuard.ParityConfig({
            paused: false,
            perTxCap7d: 5_000_000_000, // 500 USDC (7d)
            rollingWindowCap7d: 10_000_000_000, // 1,000 USDC (7d)
            rollingWindowSec: 3600
        });

        destRouter = new ArbiterDestRouter(owner, "base-sepolia", address(bridge), parity);
        solverRouter = new SolverSettlementRouter(owner, "base-sepolia", address(bridge), parity);

        bridge.setAllowedRouter(address(destRouter), true);
        bridge.setAllowedRouter(address(solverRouter), true);

        destRouter.setAllowedCaller(executor, true);
        destRouter.setAllowedVenue(address(swapAdapter), true);
        destRouter.setTokenDecimals(address(baapl), 18);

        solverRouter.setAllowedSolver(solver, true);
        solverRouter.setTokenDecimals(address(baapl), 18);

        // 1 USDC (1e6) -> 0.005 bAAPL (5e15) at $200/share -> rate = 5e15 * 1e18 / 1e6 = 5e27
        swapAdapter.setRate(address(usdc), address(baapl), 5e27);
        baapl.mint(address(swapAdapter), 100e18);
        usdc.mint(executor, 2_000e6);
        baapl.mint(solver, 100e18);

        vm.deal(executor, 1 ether);
        vm.deal(solver, 1 ether);
    }

    function test_GearB_ExecuteSwapAndProve() public {
        bytes32 intentId = bytes32(uint256(1));
        vm.startPrank(executor);
        usdc.approve(address(destRouter), 200e6);
        (uint256 outRaw, uint256 norm7d, uint256 dust) = destRouter.executeSwapAndProve{value: 0.001 ether}(
            ArbiterDestRouter.SwapAndProveParams({
                intentId: intentId,
                tokenIn: address(usdc),
                amountIn6d: 200e6, // $200 -> 1.0 bAAPL
                tokenOut: address(baapl),
                minOutRaw: 99e16,
                recipient: user,
                venueAdapter: address(swapAdapter),
                swapData: "",
                deadlineSec: uint64(block.timestamp + 300),
                feePaid7d: 500_000
            })
        );
        vm.stopPrank();

        assertEq(outRaw, 1e18);
        assertEq(norm7d, 10_000_000); // 1.0 in 7 decimals
        assertEq(dust, 0);
        assertEq(baapl.balanceOf(user), 1e18);
        assertEq(gateway.calls(), 1);
        assertEq(gasService.totalPaid(), 0.001 ether);
        assertEq(keccak256(bytes(gateway.lastChain())), keccak256(bytes("stellar-2026-q1-2")));
        IMessageBridge.FillProof memory decoded = abi.decode(gateway.lastPayload(), (IMessageBridge.FillProof));
        assertEq(decoded.srcRouter, address(bridge));

        // Replay guard rejects duplicate intentId
        vm.startPrank(executor);
        usdc.approve(address(destRouter), 200e6);
        vm.expectRevert(abi.encodeWithSelector(ArbiterDestRouter.IntentAlreadyProcessed.selector, intentId));
        destRouter.executeSwapAndProve(
            ArbiterDestRouter.SwapAndProveParams({
                intentId: intentId,
                tokenIn: address(usdc),
                amountIn6d: 200e6,
                tokenOut: address(baapl),
                minOutRaw: 99e16,
                recipient: user,
                venueAdapter: address(swapAdapter),
                swapData: "",
                deadlineSec: uint64(block.timestamp + 300),
                feePaid7d: 0
            })
        );
        vm.stopPrank();
    }

    function test_GearA_SolverFillIntent() public {
        bytes32 intentId = bytes32(uint256(2));
        vm.startPrank(solver);
        baapl.approve(address(solverRouter), 1.05e18);
        (uint256 norm7d, uint256 dust) = solverRouter.fillIntent{value: 0.001 ether}(
            SolverSettlementRouter.SolverFillParams({
                intentId: intentId,
                recipient: user,
                tokenOut: address(baapl),
                amountIn6d: 200e6,
                amountOutRaw: 1.05e18,
                minOutRaw: 1e18,
                deadlineSec: uint64(block.timestamp + 300),
                feePaid7d: 0
            })
        );
        vm.stopPrank();

        assertEq(norm7d, 10_500_000);
        assertEq(dust, 0);
        assertEq(baapl.balanceOf(user), 1.05e18);
        assertEq(gateway.calls(), 1);
        IMessageBridge.FillProof memory decodedSolver = abi.decode(gateway.lastPayload(), (IMessageBridge.FillProof));
        assertEq(decodedSolver.srcRouter, address(bridge));
    }

    function test_ParityPauseAndRateLimit() public {
        // Per-tx cap is 500 USDC (7d = 5_000_000_000)
        vm.startPrank(executor);
        usdc.approve(address(destRouter), 600e6);
        vm.expectRevert(ParityGuard.RateLimitExceeded.selector);
        destRouter.executeSwapAndProve(
            ArbiterDestRouter.SwapAndProveParams({
                intentId: bytes32(uint256(3)),
                tokenIn: address(usdc),
                amountIn6d: 600e6,
                tokenOut: address(baapl),
                minOutRaw: 1,
                recipient: user,
                venueAdapter: address(swapAdapter),
                swapData: "",
                deadlineSec: uint64(block.timestamp + 300),
                feePaid7d: 0
            })
        );
        vm.stopPrank();

        // Pause blocks execution
        destRouter.setParity(
            ParityGuard.ParityConfig({
                paused: true,
                perTxCap7d: 5_000_000_000,
                rollingWindowCap7d: 10_000_000_000,
                rollingWindowSec: 3600
            })
        );
        vm.startPrank(executor);
        vm.expectRevert(ParityGuard.Paused.selector);
        destRouter.executeSwapAndProve(
            ArbiterDestRouter.SwapAndProveParams({
                intentId: bytes32(uint256(4)),
                tokenIn: address(usdc),
                amountIn6d: 100e6,
                tokenOut: address(baapl),
                minOutRaw: 1,
                recipient: user,
                venueAdapter: address(swapAdapter),
                swapData: "",
                deadlineSec: uint64(block.timestamp + 300),
                feePaid7d: 0
            })
        );
        vm.stopPrank();
    }

    function testFuzz_DecimalNormRoundTrip(uint128 amount18d) public pure {
        (uint256 a7, uint256 dust) = DecimalNorm.normalize18To7(uint256(amount18d));
        (uint256 back18,) = DecimalNorm.normalize7To18(a7);
        assertEq(back18 + dust, uint256(amount18d));
        assertLt(dust, 1e11);
    }

    function testFuzz_Decimal7To6RoundTrip(uint64 amount7d) public pure {
        (uint256 a6, uint256 dust) = DecimalNorm.normalize7To6(uint256(amount7d));
        (uint256 back7,) = DecimalNorm.normalize6To7(a6);
        assertEq(back7 + dust, uint256(amount7d));
        assertLt(dust, 10);
    }
}
