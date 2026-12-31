import { config as loadEnv } from "dotenv";
import { resolve } from "node:path";
import { PrismaClient } from "@prisma/client";
import { IndexerService } from "./service.js";

loadEnv({ path: resolve(process.cwd(), ".env") });
loadEnv({ path: resolve(process.cwd(), "../../.env") });

export * from "./watchers/stellar.js";
export * from "./watchers/evm.js";
export * from "./watchers/rails.js";
export * from "./watchers/live-sync.js";
export * from "./reconciler.js";
export * from "./keeper/ttl.js";
export * from "./service.js";

const isDirectEntry = process.argv[1]?.endsWith("dist/index.js");
if (isDirectEntry) {
  const prisma = new PrismaClient();
  const contractIds = [
    process.env.SOROBAN_POLICY_PASSPORT_ID ?? "",
    process.env.SOROBAN_TREASURY_VAULT_ID ?? "",
    process.env.SOROBAN_CLEARING_LEDGER_ID ?? "",
    process.env.SOROBAN_INTENT_ESCROW_ID ?? "",
    process.env.SOROBAN_MESSAGING_ADAPTER_ID ?? "",
  ].filter(Boolean);

  const network = process.env.STELLAR_NETWORK ?? "testnet";
  const indexer = new IndexerService(prisma, {
    axelarApiUrl: process.env.AXELAR_GMP_API_URL ?? "https://testnet.api.axelarscan.io",
    stellarRpcUrl: process.env.STELLAR_RPC_URL ?? "https://soroban-testnet.stellar.org",
    stellarNetworkPassphrase:
      process.env.STELLAR_NETWORK_PASSPHRASE ?? "Test SDF Network ; September 2015",
    contractIds,
    escrowContractId: process.env.SOROBAN_INTENT_ESCROW_ID,
    ledgerContractId: process.env.SOROBAN_CLEARING_LEDGER_ID,
    keeperSecret: process.env.KEEPER_STELLAR_SECRET,
    evmRpcUrl: process.env.BASE_SEPOLIA_RPC_URL ?? "https://sepolia.base.org",
    evmDestRouterAddress: process.env.EVM_ARB_DEST_ROUTER_ADDRESS as `0x${string}` | undefined,
    evmChainName: process.env.EVM_PRIMARY_CHAIN ?? "base-sepolia",
    cursorSource: `stellar:${network}`,
  });
  indexer.start();

  const shutdown = async () => {
    indexer.stop();
    await prisma.$disconnect();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}
