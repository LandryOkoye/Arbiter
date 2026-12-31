import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { Keypair } = require("@stellar/stellar-sdk");
const { PrismaClient } = require("@prisma/client");

const apiRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error("DATABASE_URL is required for the Postgres HITL E2E proof");
}
if (!existsSync(resolve(apiRoot, "dist/main.js"))) {
  throw new Error("apps/api/dist/main.js is missing; run pnpm --filter @arbiter/api build first");
}

function freePort() {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      server.close(() => resolvePort(port));
    });
  });
}

async function waitForHealth(base, child, output) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`API exited before boot (${child.exitCode}):\n${output()}`);
    }
    try {
      const res = await fetch(`${base}/v1/health`);
      if (res.ok) return await res.json();
    } catch {
      // still booting
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 150));
  }
  throw new Error(`API did not become healthy:\n${output()}`);
}

async function postJson(base, path, body, token) {
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${base}${path}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`${path} returned ${res.status}: ${text}`);
  }
  return JSON.parse(text);
}

function sep53Sign(kp, message) {
  const digest = createHash("sha256")
    .update(Buffer.concat([Buffer.from("Stellar Signed Message:\n", "utf8"), Buffer.from(message, "utf8")]))
    .digest();
  return Buffer.from(kp.sign(digest)).toString("base64");
}

function assert(condition, message) {
  if (!condition) throw new Error(`E2E assertion failed: ${message}`);
}

const port = await freePort();
const base = `http://127.0.0.1:${port}`;
let apiOutput = "";
const child = spawn(process.execPath, ["dist/main.js"], {
  cwd: apiRoot,
  env: {
    ...process.env,
    API_PORT: String(port),
    DATABASE_URL: databaseUrl,
    JWT_SECRET: process.env.JWT_SECRET ?? "e2e-jwt-secret-at-least-16-chars",
  },
  stdio: ["ignore", "pipe", "pipe"],
});
child.stdout.on("data", (chunk) => {
  apiOutput += String(chunk);
});
child.stderr.on("data", (chunk) => {
  apiOutput += String(chunk);
});

const prisma = new PrismaClient();

try {
  const health = await waitForHealth(base, child, () => apiOutput);

  const ownerKp = Keypair.random();
  const owner = ownerKp.publicKey();
  const destRecipient = "0x000000000000000000000000000000000000dEaD";

  const challenge = await postJson(base, "/v1/auth/challenge", { address: owner });
  const auth = await postJson(base, "/v1/auth/verify", {
    address: owner,
    signature: sep53Sign(ownerKp, challenge.message),
  });
  const token = auth.accessToken;
  assert(token, "auth verification returned an access token");

  await postJson(
    base,
    "/v1/policy/tx/update",
    {
      ownerAddress: owner,
      maxExposurePerAsset7d: "5000000000",
      maxTradeSize7d: "5000000000",
      dailyVolumeCap7d: "50000000000",
      maxSlippageBps: 100,
      maxPegDriftBps: 50,
      hitlThreshold7d: "2000000000",
      approvedVenues: ["mock-rwa"],
      approvedIssuers: ["backed"],
      approvedChains: ["base-sepolia"],
      approvedRecipients: [destRecipient],
      complianceMode: "PERMISSIONLESS",
      paused: false,
    },
    token,
  );

  const trade = {
    ownerAddress: owner,
    destChain: "base-sepolia",
    destRecipient,
    assetId: "bAAPL",
    amountIn7d: "2000000000",
    maxSlippageBps: 50,
    ttlSec: 300,
    auctionDurationSec: 30,
  };
  const terms = await postJson(base, "/v1/intents/terms", trade, token);
  assert(terms.requiresHitl === true, "terms require HITL");
  assert(/^0x[0-9a-f]{64}$/.test(terms.intentId), "terms endpoint issued a 32-byte intentId");
  assert(terms.terms.intentId === terms.intentId, "terms body carries the same intentId");
  assert(terms.signingMessage.includes(`Intent ID: ${terms.intentId}`), "message binds intentId");
  assert(terms.signingMessage.includes("Asset: bAAPL"), "message shows asset");
  assert(terms.signingMessage.includes("Amount: 200 USDC (2000000000 base units"), "message shows readable amount");
  assert(terms.signingMessage.includes(`Recipient: ${destRecipient}`), "message shows recipient");
  assert(terms.signingMessage.includes("Chain: base-sepolia"), "message shows chain");
  assert(terms.signingMessage.includes("Min Out:"), "message shows min out");
  assert(terms.signingMessage.includes(`Terms Hash: ${terms.termsHash}`), "message shows terms hash");
  assert(terms.signingMessage.includes(`Nonce: ${terms.nonce}`), "message shows nonce");
  assert(terms.signingMessage.includes(String(terms.expiresAtMs)), "message shows expiry");

  const approvalSignature = sep53Sign(ownerKp, terms.signingMessage);
  const approved = await postJson(
    base,
    "/v1/intents/hitl-approve",
    {
      ownerAddress: owner,
      intentId: terms.intentId,
      signature: approvalSignature,
      termsHash: terms.termsHash,
      nonce: terms.nonce,
    },
    token,
  );
  assert(approved.intentId === terms.intentId, "approval uses the terms intentId");
  assert(approved.signature === approvalSignature, "approval stored the signature");

  const created = await postJson(
    base,
    "/v1/intents",
    { ...trade, intentId: terms.intentId, venue: "mock-rwa", issuer: "backed" },
    token,
  );
  assert(created.intentId === terms.intentId, "created intent uses the same intentId");
  assert(created.state === "INTENT_CREATED", "created intent starts in INTENT_CREATED");

  const dbApproval = await prisma.hitlTermsApproval.findUnique({
    where: { intentId: terms.intentId },
  });
  const dbIntent = await prisma.intent.findUnique({ where: { intentId: terms.intentId } });
  const dbRailJob = await prisma.railJob.findUnique({
    where: { idempotencyKey: `${terms.intentId}:open_auction` },
  });
  assert(dbApproval, "Postgres has the HITL terms approval row");
  assert(dbApproval.used === true, "Postgres approval row was consumed");
  assert(dbApproval.signature === approvalSignature, "Postgres approval row signature matches");
  assert(dbApproval.signingMessage === terms.signingMessage, "Postgres signed message matches");
  assert(dbIntent?.state === "INTENT_CREATED", "Postgres intent row exists in INTENT_CREATED");
  assert(dbRailJob?.step === "OPEN_AUCTION", "Postgres rail job was queued");

  console.log("API health:", JSON.stringify(health));
  console.log("Terms intentId:", terms.intentId);
  console.log("Terms hash:", terms.termsHash);
  console.log("Signing message:\n" + terms.signingMessage);
  console.log(
    "Approval response:",
    JSON.stringify({
      intentId: approved.intentId,
      termsHash: approved.termsHash,
      nonce: approved.nonce,
      signatureLength: approved.signature.length,
    }),
  );
  console.log(
    "Created intent:",
    JSON.stringify({ intentId: created.intentId, state: created.state }),
  );
  console.log(
    "Postgres HitlTermsApproval:",
    JSON.stringify(
      {
        intentId: dbApproval.intentId,
        ownerAddress: dbApproval.ownerAddress,
        termsHash: dbApproval.termsHash,
        nonce: dbApproval.nonce,
        assetId: dbApproval.assetId,
        destChain: dbApproval.destChain,
        destRecipient: dbApproval.destRecipient,
        amountIn7d: dbApproval.amountIn7d,
        minOutRaw: dbApproval.minOutRaw,
        signatureLength: dbApproval.signature?.length ?? 0,
        used: dbApproval.used,
        expiresAtMs: dbApproval.expiresAtMs.toString(),
      },
      null,
      2,
    ),
  );
  console.log(
    "Postgres Intent:",
    JSON.stringify(
      {
        intentId: dbIntent.intentId,
        ownerAddress: dbIntent.ownerAddress,
        assetId: dbIntent.assetId,
        destChain: dbIntent.destChain,
        destRecipient: dbIntent.destRecipient,
        amountIn7d: dbIntent.amountIn7d,
        minOutRaw: dbIntent.minOutRaw,
        state: dbIntent.state,
      },
      null,
      2,
    ),
  );
  console.log(
    "Postgres RailJob:",
    JSON.stringify(
      {
        idempotencyKey: dbRailJob.idempotencyKey,
        intentId: dbRailJob.intentId,
        step: dbRailJob.step,
        status: dbRailJob.status,
      },
      null,
      2,
    ),
  );
  console.log("HITL E2E PASS: one approval-required intent completed against Postgres");
} catch (err) {
  console.error("HITL E2E FAILED:", err);
  console.error("API output:\n" + apiOutput);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect().catch(() => undefined);
  child.kill("SIGTERM");
}
