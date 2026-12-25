import { PrismaClient } from "@prisma/client";
import { AgentRunner } from "./runner.js";

export * from "./venues/scanner.js";
export * from "./risk/provenance.js";
export * from "./routing/benchmark.js";
export * from "./auction/orchestrator.js";
export * from "./executor/gear-b.js";
export * from "./copilot/parser.js";
export * from "./runner.js";

const isDirectEntry = process.argv[1]?.endsWith("dist/index.js");
if (isDirectEntry) {
  const prisma = new PrismaClient();
  const runner = new AgentRunner(prisma);
  runner.start();

  const shutdown = async () => {
    runner.stop();
    await prisma.$disconnect();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}
