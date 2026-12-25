import { PrismaClient } from "@prisma/client";
import { IndexerService } from "./service.js";

export * from "./watchers/stellar.js";
export * from "./watchers/evm.js";
export * from "./watchers/rails.js";
export * from "./reconciler.js";
export * from "./keeper/ttl.js";
export * from "./service.js";

const isDirectEntry = process.argv[1]?.endsWith("dist/index.js");
if (isDirectEntry) {
  const prisma = new PrismaClient();
  const axelarApiUrl = process.env.AXELAR_GMP_API_URL ?? "https://testnet.api.axelarscan.io";
  const indexer = new IndexerService(prisma, axelarApiUrl);
  indexer.start();

  const shutdown = async () => {
    indexer.stop();
    await prisma.$disconnect();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}
