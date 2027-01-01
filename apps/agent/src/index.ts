import { config as loadEnv } from "dotenv";
import { resolve } from "node:path";
import { CCTP_STELLAR } from "@arbiter/config";
import { PrismaClient } from "@prisma/client";
import type { Hex } from "viem";
import { LiveBaseSepoliaExecutor, LiveSorobanExecutor } from "./executor/live-clients.js";
import { AgentRunner } from "./runner.js";

loadEnv({ path: resolve(process.cwd(), ".env") });
loadEnv({ path: resolve(process.cwd(), "../../.env") });

export * from "./venues/live-quoters.js";
export * from "./venues/scanner.js";
export * from "./risk/provenance.js";
export * from "./routing/benchmark.js";
export * from "./auction/orchestrator.js";
export * from "./executor/gear-b.js";
export * from "./executor/live-clients.js";
export * from "./copilot/parser.js";
export * from "./runner.js";

const isDirectEntry = process.argv[1]?.endsWith("dist/index.js");
if (isDirectEntry) {
  const prisma = new PrismaClient();
  const agentSecret = process.env.AGENT_STELLAR_SECRET;
  const escrowId = process.env.SOROBAN_INTENT_ESCROW_ID;
  const usdcSacId = process.env.STELLAR_USDC_SAC_ID;

  const sorobanExecutor =
    agentSecret && escrowId && usdcSacId
      ? new LiveSorobanExecutor({
          rpcUrl: process.env.STELLAR_RPC_URL ?? "https://soroban-testnet.stellar.org",
          networkPassphrase:
            process.env.STELLAR_NETWORK_PASSPHRASE ?? "Test SDF Network ; September 2015",
          agentSecret,
          escrowContractId: escrowId,
          cctpTokenMessengerId: CCTP_STELLAR.testnet.tokenMessengerMinter,
          usdcSacId,
          messagingContractId: process.env.SOROBAN_MESSAGING_ADAPTER_ID,
        })
      : undefined;

  const agentEvmKey = process.env.AGENT_EVM_PRIVATE_KEY;
  const messageTransmitterV2 = process.env.BASE_SEPOLIA_CCTP_MESSAGE_TRANSMITTER_V2 as
    | Hex
    | undefined;
  const nativeGasRaw = process.env.EVM_AXELAR_GAS_VALUE_WEI?.trim();
  const evmExecutor =
    agentEvmKey && messageTransmitterV2
      ? new LiveBaseSepoliaExecutor({
          rpcUrl: process.env.BASE_SEPOLIA_RPC_URL ?? "https://sepolia.base.org",
          privateKey: agentEvmKey,
          messageTransmitterV2,
          destRouter: process.env.EVM_ARB_DEST_ROUTER_ADDRESS as Hex | undefined,
          solverRouter: process.env.EVM_SOLVER_ROUTER_ADDRESS as Hex | undefined,
          usdcAddress: process.env.BASE_SEPOLIA_USDC_ADDRESS as Hex | undefined,
          venueAdapter: (process.env.EVM_MOCK_SWAP_ADAPTER_ADDRESS ??
            process.env.EVM_MOCK_RWA_ADDRESS) as Hex | undefined,
          nativeGasValueWei: nativeGasRaw ? BigInt(nativeGasRaw) : 0n,
        })
      : undefined;

  const runner = new AgentRunner(prisma, 3_000, sorobanExecutor, evmExecutor, {
    irisApiUrl: process.env.CIRCLE_IRIS_API_URL,
  });
  runner.start();

  const shutdown = async () => {
    runner.stop();
    await prisma.$disconnect();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}
