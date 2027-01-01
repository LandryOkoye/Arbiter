# Arbiter

**Arbiter** is an agentic cross-chain trading terminal and clearing layer for tokenized real-world assets (RWAs). **Stellar (Soroban Protocol 30)** serves as the treasury vault, policy engine, and immutable clearing ledger, while external chains (**Base Sepolia** in M1) act as execution venues where deep native liquidity already lives.

> **Live Demo:** `<LIVE_DEMO_URL>` *(placeholder — deployment coming next)*  
> **Network:** Stellar Testnet (Protocol 30) + Base Sepolia (`84532`) + Circle CCTP V2 (Domain 27 → 6) + Axelar GMP

---

## What It Does

Instead of wrapping tokenized equities onto Stellar or building a custom bridge, Arbiter keeps RWAs on their native chains and coordinates asynchronous, policy-checked cross-chain execution from a single Stellar vault:

1. **Treasury Vault (`treasury-vault`):** Holds user USDC on Soroban, reserves escrow for open intents, and parks idle funds in yield (`yield-adapter-mock` on Circle Testnet USDC; `yield-adapter-blend` verified live against Blend `TestnetV2` on XLM).
2. **Policy & Risk Passport (`policy-passport`):** Enforces on-chain guardrails before capital leaves the vault—max trade size, exposure/daily caps, slippage and NAV peg-drift circuit breakers, approved venues/issuers/recipients, human-in-the-loop (`HITL`) thresholds, and optional **M4** single-use Ed25519 compliance attestations (`AUTH_REQUIRED`, `AUTH_REVOCABLE`, clawback, SEP-8).
3. **Two-Gear Hybrid Execution:**
   - **Gear A — Solver Auction (fast path):** External/competing solvers bid to beat the agent's benchmark and fill from destination-chain inventory; Axelar GMP returns a fill proof to settle escrow on Soroban.
   - **Gear B — Direct Routing (guaranteed fallback):** If no solver wins before the auction window closes, `@arbiter/agent` executes the cross-chain leg itself via **Circle CCTP V2** (Domain 27 → 6), swaps on Base Sepolia, and relays the **Axelar GMP** fill proof back to Stellar.
4. **Async Saga & Auto-Refunds (`intent-escrow`):** Every cross-chain trade follows an explicit state machine (`INTENT_CREATED → AUCTION_OPEN → LEG_DISPATCHED → SETTLED`, or `TIMED_OUT → REFUNDED`) with time-bounded deadlines synced from on-chain state.
5. **Immutable Clearing Ledger & Ops (`clearing-ledger` + `@arbiter/indexer`):** Records intent IDs, winning solver/route, realized output, dust reconciliation, corporate actions (splits/dividends/rebasing), dual-side pause/cap parity checks, and automated Soroban TTL extensions.

---

## Who It Is For

- **Treasury operators & DAO/desk traders** holding USDC on Stellar who want one-click access to tokenized RWAs on EVM L2s with hard on-chain risk caps and automatic timeout refunds.
- **Autonomous trading agents & bots** that need a reusable Soroban Policy & Risk Passport (`POST /v1/policy/check` + on-chain enforcement) so they can route orders without unrestricted wallet access.
- **Solvers & market makers** competing in Gear A auctions to fill cross-chain RWA intents out of destination-chain inventory against a transparent benchmark.
- **Compliance-gated RWA issuers & integrators** opting into M4 permissioned mode with Horizon issuer flags, SEP-8 checks, and single-use on-chain compliance attestations.

---

## Architecture

```mermaid
flowchart LR
    Web["apps/web<br/>(Next.js Terminal)"] -->|REST + WS + Freighter| API["apps/api<br/>(NestJS Control Plane)"]
    API --> DB[("PostgreSQL 16<br/>(Prisma)")]
    Agent["apps/agent<br/>(Gear A/B Worker + Guardian)"] <--> DB
    Indexer["apps/indexer<br/>(Events, Parity, TTL Keeper)"] <--> DB

    Web -.->|Signed XDR| Soroban["Stellar Testnet (Soroban P30)<br/>vault · policy · escrow · ledger · messaging"]
    API --> Soroban
    Agent --> Soroban
    Indexer --> Soroban

    Agent <-->|Circle CCTP V2 + Axelar GMP| EVM["Base Sepolia (84532)<br/>ArbiterDestRouter · SolverSettlementRouter"]
    Indexer -.->|Parity checks| EVM
```

### Repository Layout

```text
apps/
  web/       # Next.js 16 terminal (/, /terminal, /treasury, /policy, /ledger, /solvers, /passport)
  api/       # NestJS 11 REST API, Swagger (/docs), Socket.IO (/v1/stream), SEP-53 auth, NAV oracle
  agent/     # Durable outbox worker (Gear A auction + Gear B CCTP/Axelar), venue quoters, refund guardian
  indexer/   # Soroban event reconciliation, dual-side parity monitor, instance/persistent TTL keeper
contracts/
  soroban/   # 8 Rust crates: arbiter-common, policy-passport, treasury-vault, clearing-ledger,
             #   messaging-adapter, intent-escrow, yield-adapter-mock, yield-adapter-blend
  evm/       # Foundry contracts: ArbiterDestRouter, SolverSettlementRouter, AxelarGmpBridgeAdapter,
             #   MockRwaSwapAdapter, MockRwaToken (bAAPL)
packages/
  config/              # Chain configs, asset registry, parity defaults
  types/               # Shared TS domain types and error codes
  sdk/                 # Shared helpers, hashes, and protocol utilities
  contracts-bindings/  # Generated EVM ABI bindings
  ui/                  # Shared UI components (RiskCheckCard, SagaStepper, StrKeyBadge)
```

---

## Live Stellar Testnet & Base Sepolia Deployments

All contracts below are deployed on public testnets and can be verified directly in block explorers.

### Soroban Contracts (Stellar Testnet — Protocol 30)

| Contract | Contract ID | Notes |
| --- | --- | --- |
| `policy-passport` | [`CCYJIOK7EWHUPUCELP6ZWPLCAWPJUV55Q4C7XG6Q2TFXT7PVQAO3OQTS`](https://stellar.expert/explorer/testnet/contract/CCYJIOK7EWHUPUCELP6ZWPLCAWPJUV55Q4C7XG6Q2TFXT7PVQAO3OQTS) | Active (20,812 B, M4 Ed25519 attestation enabled) |
| `treasury-vault` | [`CCDWEL3HH7OBXWX5HCHG3Y5OVTWZXBSUPDIP5YV34X6I5Q2AXPZJYTAG`](https://stellar.expert/explorer/testnet/contract/CCDWEL3HH7OBXWX5HCHG3Y5OVTWZXBSUPDIP5YV34X6I5Q2AXPZJYTAG) | Active (14,493 B, coordinator rotation enabled) |
| `yield-adapter-mock` | [`CAKK6YU4JKKZ4HR5NJ2KXRFPPKC5BH7X56GYA7IZO4RFEFOTT5YTR7U5`](https://stellar.expert/explorer/testnet/contract/CAKK6YU4JKKZ4HR5NJ2KXRFPPKC5BH7X56GYA7IZO4RFEFOTT5YTR7U5) | Active (4,030 B, paired with main Circle USDC vault) |
| `clearing-ledger` | [`CD7X44C4VWQS3Y26XZQJ5OLBA5NLWWNGO2VXDMKTBEOZE7T43XS436BY`](https://stellar.expert/explorer/testnet/contract/CD7X44C4VWQS3Y26XZQJ5OLBA5NLWWNGO2VXDMKTBEOZE7T43XS436BY) | Active (13,421 B, coordinator rotated to `CCNBL2DT...`) |
| `messaging-adapter` | [`CCQITDL37I4MIQORK6EWREPSI23G7LOS2P5FFPEPVGWFO2AC7EFYJ25U`](https://stellar.expert/explorer/testnet/contract/CCQITDL37I4MIQORK6EWREPSI23G7LOS2P5FFPEPVGWFO2AC7EFYJ25U) | Active (13,379 B, Axelar GMP mode) |
| `intent-escrow` | [`CCNBL2DTRADL2XCWFMB64LEQYINEJOPA6HYH2PCTK5TA4BEARQDBJPF7`](https://stellar.expert/explorer/testnet/contract/CCNBL2DTRADL2XCWFMB64LEQYINEJOPA6HYH2PCTK5TA4BEARQDBJPF7) | Active (35,638 B, `consume_compliance` + router rotation) |
| `blendDemoVault` | [`CA7RRC7FP37AKSRVIPK5ME3BRZIGB7MULQAZMJR2M45EU652JJVW6E7M`](https://stellar.expert/explorer/testnet/contract/CA7RRC7FP37AKSRVIPK5ME3BRZIGB7MULQAZMJR2M45EU652JJVW6E7M) | Isolated Blend `TestnetV2` demo vault (XLM reserve) |
| `blendYieldAdapter` | [`CDKPDRCL5BLTJFRY5Q2PTXZRXYBSHF5FU5R67HYBGDR6SNKCGWSP445D`](https://stellar.expert/explorer/testnet/contract/CDKPDRCL5BLTJFRY5Q2PTXZRXYBSHF5FU5R67HYBGDR6SNKCGWSP445D) | Isolated `yield-adapter-blend` wired to `CCEBVDYM...` |
| Blend `TestnetV2` Pool | [`CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF`](https://stellar.expert/explorer/testnet/contract/CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF) | External testnet pool (XLM reserve `CDLZFC3S...`) |

### EVM Contracts (Base Sepolia — Chain ID `84532`)

| Contract | Address | Notes |
| --- | --- | --- |
| `AxelarGmpBridgeAdapter` | [`0x66E15B7c9624a0857A646c4C2BDBA650C0A1BCf3`](https://sepolia.basescan.org/address/0x66E15B7c9624a0857A646c4C2BDBA650C0A1BCf3) | Live Axelar Gateway `0xe432...8E31` & GasService `0xbE40...4Cc6` |
| `ArbiterDestRouter` | [`0x2Ef88a2f65CED109CC0Fc218f1c144f69e6D9eD8`](https://sepolia.basescan.org/address/0x2Ef88a2f65CED109CC0Fc218f1c144f69e6D9eD8) | Gear B destination router (parity synced with Soroban) |
| `SolverSettlementRouter` | [`0xb0e392899a9446f22fc6bbe49c651c013fa35174`](https://sepolia.basescan.org/address/0xb0e392899a9446f22fc6bbe49c651c013fa35174) | Gear A solver fill & proof router |
| `MockRwaSwapAdapter` | [`0x97921cEdCC4Fb622FcaF6f1A9836c8Ae4F1d5C68`](https://sepolia.basescan.org/address/0x97921cEdCC4Fb622FcaF6f1A9836c8Ae4F1d5C68) | Testnet swap liquidity adapter (`bAAPL` repriced to live Yahoo `AAPL`) |
| `MockRwaToken` (`bAAPL`) | [`0x2BCF675A744d568107b1F67AC63f1640770E72AE`](https://sepolia.basescan.org/address/0x2BCF675A744d568107b1F67AC63f1640770E72AE) | 18-decimal tokenized equity mock |

### Verifiable Testnet Transaction Hashes

**1. Gear A — Live Solver Auction Settlement (`2.0 USDC → 0.01 bAAPL`, `intentId: 0x810d6771…4490`, Jan 1, 2027)**
- `create_intent` (Stellar): [`9edd1427ada99581bdade9ff0b78fbb7f9ac51f4e4edc988f4e42d1b14cbdf22`](https://stellar.expert/explorer/testnet/tx/9edd1427ada99581bdade9ff0b78fbb7f9ac51f4e4edc988f4e42d1b14cbdf22)
- `select_solver_and_dispatch` (Stellar): [`1a544d47f3ea5d91beab27ba87c318cef304f28e3bd069591921855edb3806e2`](https://stellar.expert/explorer/testnet/tx/1a544d47f3ea5d91beab27ba87c318cef304f28e3bd069591921855edb3806e2)
- `fillIntent` + Axelar `ContractCall` (Base Sepolia): [`0x1330952397f6791a866b5526d4cd92b47b993b28b416078d00fdbbdaac51677f`](https://sepolia.basescan.org/tx/0x1330952397f6791a866b5526d4cd92b47b993b28b416078d00fdbbdaac51677f)
- Axelar `messaging-adapter::execute` (Stellar, `1,624s`): [`0841aebbb985fb8ef390b1e0d56b283f012528aa128d6d9498f3a7317baf6b17`](https://stellar.expert/explorer/testnet/tx/0841aebbb985fb8ef390b1e0d56b283f012528aa128d6d9498f3a7317baf6b17)
- `settle_intent` (Stellar, `SETTLED`, `dust_7d = 0`): [`e00ba58fedaefcc5fae3385e82c0ba01c55af9aafea6cfe684e1863b7ecf0823`](https://stellar.expert/explorer/testnet/tx/e00ba58fedaefcc5fae3385e82c0ba01c55af9aafea6cfe684e1863b7ecf0823)

**2. Gear B — Live Direct Route Settlement via CCTP V2 + Axelar GMP (`2.0 USDC → 0.01 bAAPL`, `intentId: 0x0ebe92e0…0c83`, Dec 31, 2026)**
- `create_intent` (Stellar): [`e2c73e86a775a0b983c762a378d99f21878eac07416c2c9c7a62286fb62e6d77`](https://stellar.expert/explorer/testnet/tx/e2c73e86a775a0b983c762a378d99f21878eac07416c2c9c7a62286fb62e6d77)
- CCTP V2 `deposit_for_burn` (Stellar, Domain 27 → 6): [`d1a02064debfcc370fa2655b3d7cb729d73ded35e0e1291edea62b36cf9b82a7`](https://stellar.expert/explorer/testnet/tx/d1a02064debfcc370fa2655b3d7cb729d73ded35e0e1291edea62b36cf9b82a7)
- CCTP `receiveMessage` (Base Sepolia): [`0x49a9e1383247ff9a9379e5ca2b6a4e13efe7e0caf46466c68cefcc77440f02d3`](https://sepolia.basescan.org/tx/0x49a9e1383247ff9a9379e5ca2b6a4e13efe7e0caf46466c68cefcc77440f02d3)
- `executeSwapAndProve` + Axelar GMP (Base Sepolia): [`0x71fc222a7ba7b12a78c5dcb5066aeffcf0cb9ecd48c28a511ae916d18591df8c`](https://sepolia.basescan.org/tx/0x71fc222a7ba7b12a78c5dcb5066aeffcf0cb9ecd48c28a511ae916d18591df8c)
- Axelar `messaging-adapter::execute` (Stellar): [`907d571fc560f96afaeacec707fea7fec28d663b4d9e8818c2f2657500230751`](https://stellar.expert/explorer/testnet/tx/907d571fc560f96afaeacec707fea7fec28d663b4d9e8818c2f2657500230751)
- `settle_intent` (Stellar, `SETTLED`, `dust_7d = 0`): [`9bfe78926455d0a407009e0105207f818be3bd825fc47fb05ac7d1b58db7445a`](https://stellar.expert/explorer/testnet/tx/9bfe78926455d0a407009e0105207f818be3bd825fc47fb05ac7d1b58db7445a)

**3. M4 Permissioned Compliance Lifecycle (`intentId: 0x827af305…6ca61`, Jan 1, 2027)**
- `set_policy(Permissioned)`: [`3d2c493d81e424c5086a805899df996417a623507efc2311febe1b9d028e58c7`](https://stellar.expert/explorer/testnet/tx/3d2c493d81e424c5086a805899df996417a623507efc2311febe1b9d028e58c7)
- `approve_compliance` (Ed25519 single-use attestation): [`84053fac5c0f77720f21e1ef5b81308d63b36f89ee105c285c37c6a96b3c6ae5`](https://stellar.expert/explorer/testnet/tx/84053fac5c0f77720f21e1ef5b81308d63b36f89ee105c285c37c6a96b3c6ae5)
- `create_intent` (atomically consumes attestation): [`06718a01ce2a50a0b19265d757225a2085998c02e6857bc91579b65e4d626fe7`](https://stellar.expert/explorer/testnet/tx/06718a01ce2a50a0b19265d757225a2085998c02e6857bc91579b65e4d626fe7)
- `refund_intent` (restores `2.0 USDC` to vault): [`e1feb7814206cdae000631d0cac60fc2ee358b21c529c6f9cf6a6e73a151fe2d`](https://stellar.expert/explorer/testnet/tx/e1feb7814206cdae000631d0cac60fc2ee358b21c529c6f9cf6a6e73a151fe2d)

**4. Live Blend `TestnetV2` Yield Proof (isolated XLM demo vault, Jan 1, 2027)**
- `deposit` (`10.0 XLM`): [`70432e3095c42bab2d4b011bf6842b3c9946a4c27f97e5ba236ee0e9b91b7b9a`](https://stellar.expert/explorer/testnet/tx/70432e3095c42bab2d4b011bf6842b3c9946a4c27f97e5ba236ee0e9b91b7b9a)
- `park_idle_yield` (`10.0 XLM` → Blend `TestnetV2`): [`43467fda3b9fd9924b2d40d904f5ef9dfd358450fa1e559000358c1ed8cd450c`](https://stellar.expert/explorer/testnet/tx/43467fda3b9fd9924b2d40d904f5ef9dfd358450fa1e559000358c1ed8cd450c)
- `withdraw` (`9.5 XLM` auto-unwound, `+82 stroops` yield accrued): [`158494b938cf1d83d160eb487ab993ee8c5a8ad4bfe0a6bbae5962f0db07e69a`](https://stellar.expert/explorer/testnet/tx/158494b938cf1d83d160eb487ab993ee8c5a8ad4bfe0a6bbae5962f0db07e69a)

*(Note: Stellar resets testnet quarterly, which wipes contracts and history. Re-deploy and update IDs if running after a reset. Gear B hashes above were executed on the Dec 31 escrow deployment prior to the coordinator-rotation upgrades used by Gear A and M4.)*

---

## How to Run

### Prerequisites

- **Node.js** `>= 22` and **pnpm** `11.24.0`
- **Docker** (for PostgreSQL 16)
- **Freighter** browser extension switched to **Stellar Testnet** (optional for read-only browsing; required to sign deposits, policy updates, and trades)
- *(Optional, only to build/test smart contracts)* **Stellar CLI** (Protocol 30 / `wasm32v1-none`), **Rust**, and **Foundry** (`forge`)

### 1. Clone, Install, and Configure

```bash
git clone https://github.com/LandryOkoye/Arbiter.git
cd Arbiter
pnpm install
cp .env.example .env
```

Edit `.env` before starting. **Never commit real keys or `.env`.**

- Set `NAV_ORACLE_SECRET` to a **freshly generated Stellar Testnet secret key** (`S...`) — the API refuses to start if this is empty. You can generate one with `stellar keys generate arbiter-oracle --network testnet && stellar keys secret arbiter-oracle` (note: to verify signed snapshots on-chain against your own contract, register its public key via `policy-passport::set_oracle_public_key`).
- Populate the public testnet contract IDs from the tables above (`SOROBAN_TREASURY_VAULT_ID`, `SOROBAN_POLICY_PASSPORT_ID`, `SOROBAN_CLEARING_LEDGER_ID`, `SOROBAN_INTENT_ESCROW_ID`, `SOROBAN_YIELD_ADAPTER_ID`, `SOROBAN_MESSAGING_ADAPTER_ID`, and the `EVM_*` addresses) if you want full testnet interaction.
- To execute cross-chain agent/keeper transactions live, also supply testnet-only `AGENT_STELLAR_SECRET`, `KEEPER_STELLAR_SECRET`, `AGENT_EVM_PRIVATE_KEY`, and `STELLAR_USDC_SAC_ID` funded via Friendbot, Base Sepolia faucet, and Circle Testnet Faucet.

### 2. Initialize Database & Build

```bash
pnpm db:up
pnpm --filter @arbiter/api prisma:push
pnpm build
```

### 3. Start the Demo (One Command)

```bash
set -a && source .env && set +a && docker compose up -d postgres && (trap 'kill 0' EXIT INT TERM; pnpm --filter @arbiter/api start & pnpm --filter @arbiter/agent start & pnpm --filter @arbiter/indexer start & pnpm --filter @arbiter/web start & wait)
```

Once running:
- **Web Terminal:** http://localhost:3000 (routes: `/terminal`, `/treasury`, `/policy`, `/ledger`, `/solvers`, `/passport`)
- **Control Plane API & Swagger:** http://localhost:4000/docs
- **Live Saga WebSocket:** `ws://localhost:4000/v1/stream`

---

## Environment Variables Reference

All variables are listed in [`.env.example`](.env.example). None contain secrets.

| Group | Variables | Purpose |
| --- | --- | --- |
| **Database** | `DATABASE_URL`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `POSTGRES_PORT` | PostgreSQL 16 connection and Docker Compose settings |
| **API** | `API_PORT`, `CORS_ORIGIN`, `JWT_SECRET`, `ADMIN_ADDRESSES`, `REFUND_GRACE_SEC` | NestJS port (`4000`), allowed browser origin, HS256 auth signing secret, solver-registration admin `G...` addresses, refund grace window (`900..604800` sec) |
| **Stellar / Soroban** | `STELLAR_NETWORK`, `STELLAR_RPC_URL`, `STELLAR_HORIZON_URL`, `STELLAR_NETWORK_PASSPHRASE`, `STELLAR_USDC_SAC_ID` | Testnet RPC/Horizon endpoints and Circle Testnet USDC SAC contract ID |
| **Testnet Keys** *(supply your own)* | `NAV_ORACLE_SECRET` *(required)*, `AGENT_STELLAR_SECRET`, `KEEPER_STELLAR_SECRET`, `AGENT_EVM_PRIVATE_KEY` | Oracle Ed25519 signer (required for API boot), autonomous agent/keeper signers, Base Sepolia executor key |
| **Oracle & Compliance** | `NAV_ORACLE_FEED_MODE`, `NAV_ORACLE_ALLOW_FALLBACK`, `NAV_ORACLE_CACHE_TTL_MS`, `ENABLE_PERMISSIONED_RWAS`, `SEP8_DEFAULT_APPROVAL_SERVER` | `registry` (deterministic default) or `live` (Yahoo Finance + CoinGecko/DefiLlama); optional M4 Horizon/SEP-8 checks |
| **Soroban Contract IDs** | `SOROBAN_TREASURY_VAULT_ID`, `SOROBAN_POLICY_PASSPORT_ID`, `SOROBAN_CLEARING_LEDGER_ID`, `SOROBAN_INTENT_ESCROW_ID`, `SOROBAN_YIELD_ADAPTER_ID`, `SOROBAN_MESSAGING_ADAPTER_ID`, `SOROBAN_BLEND_POOL_ID`, `SOROBAN_YIELD_ADAPTER_LABEL` | Deployed Protocol 30 contract IDs (see deployment table above) |
| **Base Sepolia & Cross-Chain** | `EVM_PRIMARY_CHAIN`, `BASE_SEPOLIA_RPC_URL`, `EVM_DIRECT_EXECUTOR_ADDRESS`, `EVM_AXELAR_BRIDGE_ADDRESS`, `EVM_ARB_DEST_ROUTER_ADDRESS`, `EVM_SOLVER_ROUTER_ADDRESS`, `EVM_MOCK_SWAP_ADAPTER_ADDRESS`, `EVM_MOCK_RWA_ADDRESS`, `BASE_SEPOLIA_CCTP_MESSAGE_TRANSMITTER_V2`, `BASE_SEPOLIA_USDC_ADDRESS`, `EVM_AXELAR_GAS_VALUE_WEI`, `CIRCLE_IRIS_API_URL`, `AXELAR_GMP_API_URL`, `AXELAR_STELLAR_CHAIN_NAME`, `AXELAR_EVM_CHAIN_NAME` | Destination routers, CCTP V2 endpoints, Axelar GMP chain names & gas value |
| **Agent Quoters** | `AGENT_QUOTE_MODE`, `AGENT_QUOTE_ALLOW_FALLBACK`, `AGENT_RFQ_QUOTE_URL` | `live` (Horizon SDEX, EVM/Uniswap V3, optional HTTP RFQ) or `synthetic` |
| **Frontend** | `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_WS_URL`, `NEXT_PUBLIC_STELLAR_NETWORK` | API base URL, WebSocket URL, and Stellar network displayed in `apps/web` |

---

## Verification & Tests

```bash
# TypeScript workspace (packages + api + agent + indexer + web)
pnpm typecheck && pnpm build && pnpm test

# Soroban contracts (Rust + Protocol 30 128 KiB Wasm size gate)
pnpm test:soroban && pnpm build:soroban && pnpm check:wasm-size

# EVM contracts (Foundry)
pnpm test:evm

# Browser E2E (Playwright across all 7 routes; build @arbiter/web first)
pnpm --filter @arbiter/web exec playwright test --workers=1
```

---

## Security & Testnet Notes

- Testnet only: never supply mainnet private keys in `.env`.
- Production deployments should move `NAV_ORACLE_SECRET` and any M4 compliance signer key into dedicated KMS/HSM isolation rather than sharing a single key.
- Freighter wallets interacting with `/treasury` must be switched to **Stellar Testnet** and hold Testnet XLM plus a Circle Testnet USDC trustline (`faucet.circle.com`).
