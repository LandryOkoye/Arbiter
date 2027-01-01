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
import {FillProofCodec} from "../src/libraries/FillProofCodec.sol";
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

    function _word(bytes memory data, uint256 offset) internal pure returns (bytes32) {
        bytes32 result;
        assembly {
            result := mload(add(add(data, 32), offset))
        }
        return result;
    }

    function _addrAt(bytes memory data, uint256 offset) internal pure returns (address) {
        return address(uint160(uint256(_word(data, offset))));
    }

    function _u128At(bytes memory data, uint256 offset) internal pure returns (uint128) {
        uint256 result;
        assembly {
            result := shr(128, mload(add(add(data, 32), offset)))
        }
        return uint128(result);
    }

    function _u64At(bytes memory data, uint256 offset) internal pure returns (uint64) {
        uint256 result;
        assembly {
            result := shr(192, mload(add(add(data, 32), offset)))
        }
        return uint64(result);
    }

    function _assertCanonicalPayload(
        bytes memory payload,
        bytes32 intentId,
        address router,
        address tokenOut,
        address recipient,
        address filler,
        uint128 amountIn6d,
        uint128 amountOutRaw,
        uint64 filledAtSec,
        uint64 nonce
    ) internal pure {
        assertEq(payload.length, 244);
        assertEq(_word(payload, 4), intentId);
        assertEq(_word(payload, 36), bytes32("base-sepolia"));
        assertEq(_addrAt(payload, 68), router);
        assertEq(_addrAt(payload, 100), tokenOut);
        assertEq(_addrAt(payload, 132), recipient);
        assertEq(_addrAt(payload, 164), filler);
        assertEq(_u128At(payload, 196), amountIn6d);
        assertEq(_u128At(payload, 212), amountOutRaw);
        assertEq(_u64At(payload, 228), filledAtSec);
        assertEq(_u64At(payload, 236), nonce);
    }

    function test_FillProofCodecSharedVector() public pure {
        IMessageBridge.FillProof memory proof = IMessageBridge.FillProof({
            intentId: bytes32(0x0101010101010101010101010101010101010101010101010101010101010101),
            chain: bytes32("base-sepolia"),
            router: address(0x1111111111111111111111111111111111111111),
            tokenOut: address(0x2222222222222222222222222222222222222222),
            recipient: address(0x3333333333333333333333333333333333333333),
            filler: address(0x4444444444444444444444444444444444444444),
            amountIn6d: 250_000_000,
            amountOutRaw: 1_050_000,
            filledAtSec: 1_700_000_000,
            nonce: 7
        });
        bytes memory encoded = FillProofCodec.encode(proof);
        assertEq(encoded.length, 244);
        assertEq(
            encoded,
            hex"415242310101010101010101010101010101010101010101010101010101010101010101626173652d7365706f6c6961000000000000000000000000000000000000000000000000000000000000000011111111111111111111111111111111111111110000000000000000000000002222222222222222222222222222222222222222000000000000000000000000333333333333333333333333333333333333333300000000000000000000000044444444444444444444444444444444444444440000000000000000000000000ee6b28000000000000000000000000000100590000000006553f1000000000000000007"
        );
    }

    function test_GearB_ExecuteSwapAndProve() public {
        bytes32 intentId = bytes32(uint256(1));
        vm.startPrank(executor);
        usdc.approve(address(destRouter), 200e6);
        (uint256 outRaw, uint256 norm7d, uint256 dust) = destRouter.executeSwapAndProve{value: 0.001 ether}(
            ArbiterDestRouter.SwapAndProveParams({
                intentId: intentId,
                tokenIn: address(usdc),
                amountIn6d: 200e6, // $200 -> 1.0 bAAPL at $200/share (quote minOut 0.9925125)
                tokenOut: address(baapl),
                minOutRaw: 992_512_500_000_000_000,
                recipient: user,
                venueAdapter: address(swapAdapter),
                swapData: "",
                deadlineSec: uint64(block.timestamp + 300)
            })
        );
        vm.stopPrank();

        assertEq(outRaw, 1e18);
        assertGe(outRaw, 992_512_500_000_000_000);
        assertEq(norm7d, 10_000_000); // 1.0 in 7 decimals
        assertEq(dust, 0);
        assertEq(baapl.balanceOf(user), 1e18);
        assertEq(gateway.calls(), 1);
        assertEq(gasService.totalPaid(), 0.001 ether);
        assertEq(keccak256(bytes(gateway.lastChain())), keccak256(bytes("stellar-2026-q1-2")));

        _assertCanonicalPayload(
            gateway.lastPayload(),
            intentId,
            address(destRouter),
            address(baapl),
            user,
            executor,
            200e6,
            1e18,
            uint64(block.timestamp),
            1
        );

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
                minOutRaw: 992_512_500_000_000_000,
                recipient: user,
                venueAdapter: address(swapAdapter),
                swapData: "",
                deadlineSec: uint64(block.timestamp + 300)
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
                deadlineSec: uint64(block.timestamp + 300)
            })
        );
        vm.stopPrank();

        assertEq(norm7d, 10_500_000);
        assertEq(dust, 0);
        assertEq(baapl.balanceOf(user), 1.05e18);
        assertEq(gateway.calls(), 1);
        _assertCanonicalPayload(
            gateway.lastPayload(),
            intentId,
            address(solverRouter),
            address(baapl),
            user,
            solver,
            200e6,
            1.05e18,
            uint64(block.timestamp),
            1
        );
    }

    function test_BridgeRejectsRouterMismatch() public {
        IMessageBridge.FillProof memory proof = IMessageBridge.FillProof({
            intentId: bytes32(uint256(3)),
            chain: bytes32("base-sepolia"),
            router: address(solverRouter),
            tokenOut: address(baapl),
            recipient: user,
            filler: executor,
            amountIn6d: 1,
            amountOutRaw: 1,
            filledAtSec: uint64(block.timestamp),
            nonce: 1
        });
        vm.prank(address(destRouter));
        vm.expectRevert(AxelarGmpBridgeAdapter.RouterMismatch.selector);
        bridge.sendFillProof(proof);
    }

    function test_RoutersRejectAmountsOverUint128() public {
        uint256 tooLarge = uint256(type(uint128).max) + 1;

        vm.prank(executor);
        vm.expectRevert(ArbiterDestRouter.AmountTooLarge.selector);
        destRouter.executeSwapAndProve(
            ArbiterDestRouter.SwapAndProveParams({
                intentId: bytes32(uint256(4)),
                tokenIn: address(usdc),
                amountIn6d: tooLarge,
                tokenOut: address(baapl),
                minOutRaw: 1,
                recipient: user,
                venueAdapter: address(swapAdapter),
                swapData: "",
                deadlineSec: uint64(block.timestamp + 300)
            })
        );

        vm.prank(solver);
        vm.expectRevert(SolverSettlementRouter.AmountTooLarge.selector);
        solverRouter.fillIntent(
            SolverSettlementRouter.SolverFillParams({
                intentId: bytes32(uint256(5)),
                recipient: user,
                tokenOut: address(baapl),
                amountIn6d: 200e6,
                amountOutRaw: tooLarge,
                minOutRaw: 1,
                deadlineSec: uint64(block.timestamp + 300)
            })
        );

        // Destination router also rejects an oversized swap output.
        uint256 hugeRate = (tooLarge * 1e18) / 1e6;
        swapAdapter.setRate(address(usdc), address(baapl), hugeRate);
        baapl.mint(address(swapAdapter), tooLarge);
        vm.startPrank(executor);
        usdc.approve(address(destRouter), type(uint256).max);
        vm.expectRevert(ArbiterDestRouter.AmountTooLarge.selector);
        destRouter.executeSwapAndProve(
            ArbiterDestRouter.SwapAndProveParams({
                intentId: bytes32(uint256(6)),
                tokenIn: address(usdc),
                amountIn6d: 1e6,
                tokenOut: address(baapl),
                minOutRaw: 1,
                recipient: user,
                venueAdapter: address(swapAdapter),
                swapData: "",
                deadlineSec: uint64(block.timestamp + 300)
            })
        );
        vm.stopPrank();
    }

    function test_ParityPauseAndRateLimit() public {
        // Per-tx cap is 500 USDC (7d = 5_000_000_000)
        vm.startPrank(executor);
        usdc.approve(address(destRouter), 600e6);
        vm.expectRevert(ParityGuard.RateLimitExceeded.selector);
        destRouter.executeSwapAndProve(
            ArbiterDestRouter.SwapAndProveParams({
                intentId: bytes32(uint256(7)),
                tokenIn: address(usdc),
                amountIn6d: 600e6,
                tokenOut: address(baapl),
                minOutRaw: 1,
                recipient: user,
                venueAdapter: address(swapAdapter),
                swapData: "",
                deadlineSec: uint64(block.timestamp + 300)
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
                intentId: bytes32(uint256(8)),
                tokenIn: address(usdc),
                amountIn6d: 100e6,
                tokenOut: address(baapl),
                minOutRaw: 1,
                recipient: user,
                venueAdapter: address(swapAdapter),
                swapData: "",
                deadlineSec: uint64(block.timestamp + 300)
            })
        );
        vm.stopPrank();
    }

    function test_SolverRouterSetMessageBridge() public {
        address nextBridge = address(0xBEEF);
        vm.prank(owner);
        solverRouter.setMessageBridge(nextBridge);
        assertEq(address(solverRouter.messageBridge()), nextBridge);

        vm.prank(owner);
        vm.expectRevert(ParityGuard.ZeroAddress.selector);
        solverRouter.setMessageBridge(address(0));

        vm.prank(user);
        vm.expectRevert(ParityGuard.Unauthorized.selector);
        solverRouter.setMessageBridge(address(bridge));
    }

    function testFuzz_DecimalNormRoundTrip(uint128 amount18d) public pure {
        (uint256 a7, uint256 dust) = DecimalNorm.normalize18To7(uint256(amount18d));
        (uint256 back18,) = DecimalNorm.normalize7To18(a7);
        assertEq(back18 + dust, uint256(amount18d));
        assertLt(dust, 1e11);
    }

    function testFuzz_Decimal7To6RoundTrip(uint64 amount7d) public pure {
        (uint256 a6, uint256 dust) = DecimalNorm.normalize7To6(uint256(amount7d));
        assertEq(a6 * 10 + dust, uint256(amount7d));
        assertLt(dust, 10);
    }
}
