import { expect, test, type Page } from "@playwright/test";

const SAMPLE_OWNER = "GCOUEOXBV4JPQRVHXT7RCSA7H4JZMLJ2TOZP6G4WU6PCGV6IXP6MGEJS";
const SAMPLE_INTENT_ID = "0x810d6771a5a7d13988a64d709685e4f0f4c05bfddaddd5b03f75440e82934490";
const SAMPLE_PROOF_HASH = "0xf27f160b92e0ec442373ed02035492da24d247f1747d41526cb63bae51f51ac8";
const NOW_MS = Date.now();

const MOCK_INTENTS = [
  {
    id: "intent-1",
    intentId: SAMPLE_INTENT_ID,
    ownerAddress: SAMPLE_OWNER,
    destChain: "base-sepolia",
    destRecipient: "0x000000000000000000000000000000000000000000000000000000000000dead",
    assetId: "bAAPL",
    assetProvenance: "CANONICAL",
    venue: "mock-rwa",
    issuer: "backed",
    amountIn7d: "500000000",
    minOutRaw: "148000000000000000",
    maxSlippageBps: 50,
    benchmarkPrice7d: "3373300000",
    routeHash: "0xeb0aa4da1bce4be959540f5d96c9d45e1318f90c8a79420ef2b75a740df635bd",
    state: "SETTLED",
    gear: "SOLVER_AUCTION",
    winningSolver: "solver-alpha",
    fillProofHash: SAMPLE_PROOF_HASH,
    realizedOutRaw: "148500000000000000",
    realizedOut7d: "1485000",
    feePaid7d: "0",
    dust7d: "0",
    stellarTxHash: "9edd1427ada99581bdade9ff0b78fbb7f9ac51f4e4edc988f4e42d1b14cbdf22",
    cctpBurnTxHash: null,
    axelarMessageId: "0xf2f9e123cbe6c1a680760fdb18f62a7660dc0f642ed6cb5f50983091a1c3bc35",
    destTxHash: "0x1330952397f6791a866b5526d4cd92b47b993b28b416078d00fdbbdaac51677f",
    errorReason: null,
    auctionDeadlineMs: String(NOW_MS - 30_000),
    fillDeadlineMs: String(NOW_MS + 300_000),
    refundDeadlineMs: String(NOW_MS + 21_900_000),
    createdAtMs: String(NOW_MS - 120_000),
    updatedAtMs: String(NOW_MS - 10_000),
  },
];

const MOCK_NAV = [
  {
    snapshot: {
      assetId: "bAAPL",
      referencePrice7d: "3373300000",
      spotPrice7d: "3378500000",
      pegDriftBps: 15,
      observedAtMs: NOW_MS,
      source: "yahoo:AAPL+coingecko:apple-xstock",
    },
    mode: "live",
    cached: false,
    referenceSource: "yahoo:AAPL",
    spotSource: "coingecko:apple-xstock",
    referenceUpdatedAtMs: NOW_MS - 60_000,
    spotUpdatedAtMs: NOW_MS - 30_000,
  },
];

async function mockArbiterApi(page: Page) {
  // Abort Socket.IO polling/websocket probes so tests stay deterministic and fast.
  await page.route("**/socket.io/**", (route) => route.abort());

  await page.route("**/v1/**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    const json = (body: unknown, status = 200) =>
      route.fulfill({
        status,
        contentType: "application/json",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify(body),
      });

    if (req.method() === "OPTIONS") {
      return route.fulfill({
        status: 204,
        headers: {
          "access-control-allow-origin": "*",
          "access-control-allow-methods": "GET,POST,OPTIONS",
          "access-control-allow-headers": "content-type,authorization",
        },
      });
    }
    if (path === "/v1/health") return json({ ok: true });
    if (path === "/v1/oracle/nav") return json(MOCK_NAV);
    if (path === "/v1/intents") return json(MOCK_INTENTS);
    if (path === "/v1/ledger") return json(MOCK_INTENTS);
    if (path === "/v1/corporate-actions") {
      return json([
        {
          id: "ca-1",
          actionId: "0x" + "aa".repeat(32),
          assetId: "bAAPL",
          kind: "SPLIT",
          ratioNumerator: "4",
          ratioDenominator: "1",
          effectiveAtMs: String(NOW_MS - 86_400_000),
          sourceTxHash: null,
        },
      ]);
    }
    if (path === "/v1/solvers/stats") {
      return json([
        {
          id: "s-1",
          label: "solver-alpha",
          ownerAddress: SAMPLE_OWNER,
          payoutAddr: SAMPLE_OWNER,
          evmAddr: "0xbDD5A7a963EcA056f5A416268B1C2AC833E3e432",
          active: true,
          fillsWon: 12,
          fillsFailed: 0,
          avgLatencyMs: 24500,
        },
      ]);
    }
    if (path === "/v1/health/parity") {
      return json([
        {
          id: "p-1",
          side: "soroban",
          chain: "base-sepolia",
          config: { paused: false, perTxCap7d: "100000000000" },
          inSync: true,
          mismatches: [],
          observedAtMs: String(NOW_MS),
          createdAt: new Date(NOW_MS).toISOString(),
        },
        {
          id: "p-2",
          side: "evm",
          chain: "base-sepolia",
          config: { paused: false, perTxCap7d: "100000000000" },
          inSync: true,
          mismatches: [],
          observedAtMs: String(NOW_MS),
          createdAt: new Date(NOW_MS).toISOString(),
        },
      ]);
    }
    if (path === "/v1/health/ttl") {
      return json([
        {
          id: "t-1",
          contractName: "intent-escrow",
          contractId: "CCNBL2DTRADL2XCWFMB64LEQYINEJOPA6HYH2PCTK5TA4BEARQDBJPF7",
          keyLabel: "intent-escrow:instance",
          storageType: "instance",
          liveUntilLedger: 2_500_000,
          lastBumpedAt: new Date(NOW_MS).toISOString(),
          updatedAt: new Date(NOW_MS).toISOString(),
        },
      ]);
    }
    if (path.startsWith("/v1/compliance/issuer/")) {
      return json({
        issuer: path.split("/").pop(),
        authRequired: true,
        authRevocable: true,
        authImmutable: false,
        authClawbackEnabled: true,
        horizonUrl: "https://horizon-testnet.stellar.org",
        observedAtMs: NOW_MS,
      });
    }
    if (path === "/v1/policy/check") {
      return json({
        allowed: true,
        requiresHitl: false,
        violations: [],
        checkedAtMs: NOW_MS,
      });
    }
    return json({ error: `Unmocked path ${path}` }, 404);
  });
}

test.describe("Arbiter web E2E", () => {
  test("landing page renders and routes to terminal", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/socket.io/**", (route) => route.abort());
    await page.route("**/v1/health", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: '{"ok":true}' }),
    );

    await page.goto("/");
    await expect(page.getByRole("heading", { name: /ROUTE\. CLEAR\./i })).toBeVisible();
    await page
      .getByRole("navigation", { name: "Primary navigation" })
      .getByRole("link", { name: "Open Terminal" })
      .click();
    await expect(page).toHaveURL(/\/terminal$/);
    expect(errors).toEqual([]);
  });

  test("terminal displays live NAV feed drift, parses commands, and lists settled intents", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await mockArbiterApi(page);

    await page.goto("/terminal");
    await expect(page.getByText(/NAV \$337\.33 · Live \(yahoo:AAPL\)/)).toBeVisible();
    await expect(page.getByText("15 bps")).toBeVisible();
    await expect(page.getByText("solver-alpha")).toBeVisible();

    await page.getByLabel("Trade intent command").fill("Buy $250 of bCSPX under 40 bps");
    await page.getByRole("button", { name: "Parse" }).click();
    await expect(page.locator("#asset-select")).toHaveValue("bCSPX");
    await expect(page.locator("#amount-input")).toHaveValue("250");
    await expect(page.locator("#slippage-input")).toHaveValue("40");
    expect(errors).toEqual([]);
  });

  test("policy page exposes M4 opt-in mode and live issuer flag inspector", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await mockArbiterApi(page);

    await page.goto("/policy");
    await expect(page.locator("#p-mode")).toContainText("M4 Opt-In");
    await page.getByRole("button", { name: "Inspect Flags" }).click();
    await expect(page.getByText("AUTH_REQUIRED: ON")).toBeVisible();
    await expect(page.getByText("AUTH_REVOCABLE: ON")).toBeVisible();
    await expect(page.getByText("AUTH_IMMUTABLE: OFF")).toBeVisible();
    await expect(page.getByText("CLAWBACK: ON")).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("treasury page exposes Park in Yield action and offline guardrails", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await mockArbiterApi(page);

    await page.goto("/treasury");
    await expect(page.getByRole("button", { name: "Park in Yield" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Deposit USDC" })).toBeVisible();
    await expect(page.getByText("Connect Freighter to view your vault balances")).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("ledger filters settled intents and renders corporate actions", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await mockArbiterApi(page);

    await page.goto("/ledger");
    await expect(page.getByText("solver-alpha")).toBeVisible();
    await expect(page.getByText("SPLIT", { exact: true })).toBeVisible();
    await page.getByLabel("Filter clearing ledger").fill("nonexistent");
    await expect(page.getByText("No trades recorded yet.")).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("solvers & health page renders leaderboard, parity sync, and TTL monitor", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await mockArbiterApi(page);

    await page.goto("/solvers");
    await expect(page.getByText("solver-alpha")).toBeVisible();
    await expect(page.getByText("100.0%")).toBeVisible();
    await expect(page.getByText("IN SYNC").first()).toBeVisible();
    await expect(page.getByText("intent-escrow:instance")).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("passport playground runs live /v1/policy/check and displays verdict", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await mockArbiterApi(page);

    await page.goto("/passport");
    await page.locator("#pg-owner").fill(SAMPLE_OWNER);
    await page.getByRole("button", { name: "Run Check" }).click();
    await expect(page.getByText("Check complete")).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("surfaces offline guidance when API is unreachable", async ({ page }) => {
    await page.routeWebSocket("**/socket.io/**", (ws) => ws.close());
    await page.route("**/socket.io/**", (route) => route.abort());
    await page.route("**/v1/**", (route) => route.abort());

    await page.goto("/ledger");
    await expect(page.getByText(/Service is currently unavailable/)).toBeVisible();
  });
});
