import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

const CONTRACTS = [
  { name: "ArbiterDestRouter", file: "ArbiterDestRouter.sol/ArbiterDestRouter.json" },
  { name: "SolverSettlementRouter", file: "SolverSettlementRouter.sol/SolverSettlementRouter.json" },
  { name: "AxelarGmpBridgeAdapter", file: "AxelarGmpBridgeAdapter.sol/AxelarGmpBridgeAdapter.json" },
  { name: "MockRwaSwapAdapter", file: "MockRwaSwapAdapter.sol/MockRwaSwapAdapter.json" },
  { name: "MockERC20", file: "MockERC20.sol/MockERC20.json" },
];

const outRoot = resolve("contracts/evm/out");
const destDir = resolve("packages/contracts-bindings/src/evm");
mkdirSync(destDir, { recursive: true });

const exportsLines = [];
for (const c of CONTRACTS) {
  const artifactPath = resolve(outRoot, c.file);
  if (!existsSync(artifactPath)) {
    throw new Error(`Missing Foundry artifact: ${artifactPath}. Run pnpm build:evm first.`);
  }
  const artifact = JSON.parse(readFileSync(artifactPath, "utf8"));
  const constName = `${c.name}Abi`;
  const content =
    `// Auto-generated from contracts/evm/out/${c.file}\n` +
    `export const ${constName} = ${JSON.stringify(artifact.abi, null, 2)} as const;\n`;
  writeFileSync(resolve(destDir, `${c.name}.abi.ts`), content, "utf8");
  exportsLines.push(`export { ${constName} } from "./${c.name}.abi.js";`);
}

writeFileSync(resolve(destDir, "index.ts"), exportsLines.join("\n") + "\n", "utf8");
console.log(`Generated ${CONTRACTS.length} typed EVM ABI modules in ${destDir}`);
