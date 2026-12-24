# Arbiter — End-to-End Build Plan

This plan covers building **Arbiter** end-to-end—smart contracts (Soroban + EVM), shared packages, backend services (API, Agent & Router, Indexer & Reconciler), and frontend trading terminal—aligned strictly with the updated architecture in the bottom section of [Project_Summary.md](./Project_Summary.md) and the existing monorepo layout.

---

## 1. Grounded Starting State

### Existing Workspace Layout
| Path | Current State | Target Role |
|---|---|---|
| `contracts/soroban/crates/` | Empty | Rust Cargo workspace for Protocol 30 Soroban contracts |
| `contracts/evm/` | Foundry template (`Counter.sol`, nested `.git`) | EVM destination routers, swap adapters, bridge hooks |
| `packages/config` | Empty | Zod env config, chain/rail registry, Protocol 30 & CCTP addresses |
| `packages/types` | Empty | Canonical domain types, strkey types (`G`/`C`/`M`/`W`), DTOs |
| `packages/contracts-bindings` | Empty | Generated TS bindings for Soroban + Foundry ABIs |
| `packages/sdk` | Empty | Typed Arbiter client (RPC v30+, decimal math, `G...` preflight) |
| `packages/ui` | Empty | Shared React components, Saga stepper, strkey badges |
| `apps/api` | Empty | HTTP + WebSocket API gateway (NestJS + Prisma + PostgreSQL) |
| `apps/agent` | Empty | Off-chain Agent, quote aggregator, Gear A/B executor |
| `apps/indexer` | Empty | Reconciliation indexer, rail polling, TTL keeper |
| `apps/web` | Empty | Next.js trading terminal & control plane UI |

### Installed Toolchains & Verified Protocol Constants
- **Node** `v24.22.2`, **pnpm** `11.24.0`
- **Rust** `1.99.0` with `wasm32v1-none` & `wasm32-unknown-unknown`
- **Stellar CLI** `30.1.0` (`stellar-xdr 30.0.0`) — Protocol 30 ready
- **Foundry** `forge 1.8.1`
- **Verified SDK floor:** `soroban-sdk >= 30.0.0`, `@stellar/stellar-sdk >= 17.4.0` (CAP-84 `W...` muxed contract addresses + CAP-88 ms-resolution ledger headers)
- **Verified Circle CCTP Stellar Domain ID:** `27`
  - **Mainnet:** `TokenMessengerMinter` `CAE2G5Z77UP7GYPYGFOWFGW7C7J6I4YP2AFGSADRKQY62SYUFLPNFTXL` · `MessageTransmitter` `CACMENFFJPJMSDAJQLX4R7K3SFZIW2LJSE3R2UMLGSWHFHS353FVXAZV` · `CctpForwarder` `CBZL2IH7F6BIDAA3WBNXYKIXSATJGMSW7K5P5MJ6STX5RXN47TZJDF5T`
  - **Testnet:** `TokenMessengerMinter` `CDNG7HXAPBWICI2E3AUBP3YZWZELJLYSB6F5CC7WLDTLTHVM74SLRTHP` · `MessageTransmitter` `CBJ6MTCKKZG73PMDZCJMSFRD7DQEMI4FKDH7CGDSV4W6FHCRBCQAVVJY` · `CctpForwarder` `CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ`
- **Verified Primary Messaging Rail (M1 Testnet, free faucets):** **Axelar GMP**
  - **Stellar Testnet (`stellar-2026-q1-2`):** `Gateway` `CB2JYOOZPHO43R57TC5PXV22QICKIDC5NKRF62BZG2J6JYFUIQPIAYY3` · `GasService` `CCLZOCGHHC6F6JCZHEUP53LDQHRBPPCNRYXOVFZFS3O63OGRC47CKCGV` · `XLM` `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`
  - **Base Sepolia:** `Gateway` `0x5A4fA5187BddD93097dE4F6062a2E96C82Ea2d61` · `GasService` `0xeE1d04E4F9F9AdEB7be7d6996f4A726773460A87`
  - *Re-verify active Axelar Stellar Testnet addresses before Phase 1 deployment in case of a quarterly Stellar testnet reset.*
- **Primary EVM Destination Chain (M1):** **Base Sepolia**
- **Repo Hygiene Decision:** Keep `Project_Summary.md` as-is (do **not** deduplicate).

---

## 2. Target Architecture

```mermaid
flowchart TB
    subgraph Frontend["apps/web (Next.js Terminal)"]
        UI["Trade · Treasury · Policy Passport · Ledger · Health"]
    end

    subgraph Backend["Off-Chain Control Plane"]
        API["apps/api (NestJS + WS)"]
        AGENT["apps/agent (Router, Provenance, Gear A/B)"]
        IDX["apps/indexer (Reconciler + TTL Keeper)"]
        DB[("PostgreSQL + Prisma")]
    end

    subgraph Stellar["Stellar (Soroban — Protocol 30)"]
        VAULT["treasury-vault"]
        POLICY["policy-passport"]
        ESCROW["intent-escrow (Saga)"]
        LEDGER["clearing-ledger"]
        YIELD["yield-adapter"]
        MSG_S["messaging-adapter"]
    end

    subgraph Rails["Cross-Chain Capital & Messaging"]
        CCTP["Circle CCTP (Domain 27) / Iris"]
        AX["Axelar GMP (M1) · LayerZero V2 / USDT0 (M3+)"]
        SOLVERS["External Solvers / NEAR Intents / SODAX"]
    end

    subgraph Dest["Execution Venues (Base Sepolia M1 / Arb / Eth / Solana)"]
        ROUTER["ArbiterDestRouter.sol"]
        SROUTER["SolverSettlementRouter.sol"]
        DEX["Deep Local DEX / RFQ Pools"]
    end

    UI <--> API
    API <--> DB
    API --> AGENT
    AGENT <--> DB
    IDX --> DB
    IDX -.polls.-> Stellar
    IDX -.polls.-> Dest
    IDX -.polls.-> Rails

    UI -.signs.-> Stellar
    AGENT --> ESCROW
    ESCROW <--> VAULT
    ESCROW <--> POLICY
    ESCROW --> LEDGER
    VAULT <--> YIELD
    ESCROW <--> MSG_S

    AGENT --> CCTP
    AGENT --> AX
    AGENT <--> SOLVERS
    SOLVERS --> SROUTER
    CCTP --> ROUTER
    AX <--> MSG_S
    AX <--> ROUTER
    ROUTER --> DEX
    SROUTER --> DEX
    ROUTER -.fill proof.-> LZ
    SROUTER -.fill proof.-> LZ
```

---

## 3. Non-Negotiable Technical Guardrails & Shared Specs

Bake these into `arbiter-common`, `packages/types`, `packages/sdk`, and CI checks from Phase 0:

1. **Protocol 30 / CAP-84 / CAP-88**
   - Pin `soroban-sdk = "30.x"` and `@stellar/stellar-sdk >= 17.4.0`.
   - Accept and validate `G...` (classic), `M...` (muxed account), `C...` (contract), and **`W...` (muxed contract, CAP-84)** anywhere addresses are parsed, validated, stored, or rendered.
   - Parse ledger header timestamps as millisecond `TimePointMs` (CAP-88) in `apps/indexer` and `packages/sdk`.
2. **Soroban Storage TTL & Resource Caps**
   - Never assume read/write extends TTL. Every mutating entrypoint calls `extend_ttl` helper constants:
     - Persistent / Instance threshold & bump up to **max 3,110,400 ledgers (~180d)**; minimum persistent/instance **2,073,600 ledgers (~120d)**.
     - Temporary storage (nonces, ephemeral quotes, HITL challenge signatures) min **17,280 ledgers (~1d)**.
   - One persistent entry per `user` / per `intent_id` / per `policy_id` — **zero unbounded arrays/maps**.
   - CI enforces budgets: **≤ 128 KiB Wasm** per contract, **≤ 250 B** key size, **≤ 64 KiB** entry size, and test assertions verifying transactions stay well below **400M CPU**, **40 MiB RAM**, **400 footprint entries**, **200 disk R/W**.
3. **Strict Decimal Normalization (Boundary-Only)**
   - Canonical internal unit on Stellar/SAC: **7 decimals (`i128`)**.
   - EVM USDC/USDT0: **6 decimals**; EVM RWAs/ERC-20s: typically **18 decimals** (registry-driven).
   - Round **down** for user outputs (`min_out`, fill credit) and **up** for required inputs/fees; explicitly emit and track `dust` so invariants never drift:
     - `7 → 6`: `floor(amount / 10)` (track `amount % 10` dust)
     - `6 → 7`: `amount * 10` (exact)
     - `7 ↔ 18`: scale by `10^11` with checked arithmetic.
4. **Classic `G...` Account & Asset Readiness**
   - Before any inbound transfer to a `G...` address, `packages/sdk` + `apps/agent` run a preflight verifying account existence, minimum XLM reserve (including new subentry reserve if needed), and target trustline presence/authorization.
5. **Dual-Side Parity Matrix (Soroban ↔ EVM)**
   - Identical config & invariants enforced on both sides: `paused` (global & per-asset/per-rail), `per_tx_cap`, `rolling_window_cap` (rate limit), `allowed_venues`, `allowed_callers` / `allowed_bridges`, and `intent_id` replay protection.
   - `apps/indexer` continuously compares Soroban vs. EVM parity state and raises an alert on mismatch (so outbound can never succeed while inbound proof is blocked).

---

## 4. Phased Build Plan

### Phase 0 — Monorepo Foundation & Guardrail Tooling
**Goal:** Clean workspace wiring, reproducible builds, and automated Protocol 30 / size checks before writing business logic.

1. **Repo hygiene**
   - Populate root `.gitignore` (`node_modules`, `target`, `out`, `cache`, `.env*`, `dist`, `.next`).
   - Flatten nested `contracts/evm/.git` into the root repo (re-add `forge-std` cleanly as a root submodule or vendored lib).
   - Create `pnpm-workspace.yaml` covering `apps/*` and `packages/*`, root `tsconfig.base.json`, ESLint/Prettier/Biome config, and root scripts (`build`, `test`, `lint`, `typecheck`, `codegen:bindings`, `check:wasm-size`).
   - Add `docker-compose.yml` for local Postgres 16 (and optional Redis if used for queues) plus `.env.example`.
2. **`packages/config` & `packages/types`**
   - Zod-validated environment schemas shared across `api`, `agent`, `indexer`, `web`.
   - Chain & rail registry (Stellar Testnet/Mainnet, Base Sepolia/Mainnet, Arbitrum Sepolia/Mainnet, Ethereum Sepolia/Mainnet; Solana stubbed as Phase 1.5 adapter interface).
   - Canonical types: `SagaState`, `Intent`, `BenchmarkRoute`, `Quote`, `SolverBid`, `PolicyPassport`, `FillProof`, `CorporateAction`, `AssetProvenance`, `StrKeyAddress` (`G` | `M` | `C` | `W`).
3. **CI pipeline (`.github/workflows/ci.yml`)**
   - Typecheck + lint TS packages
   - `cargo test` + `stellar contract build` + **Wasm size gate (≤ 128 KiB per contract)**
   - `forge test` + gas snapshot

**Exit criteria:** `pnpm install`, `pnpm typecheck`, empty Soroban workspace build, and `forge test` all pass in CI.

---

### Phase 1 — Soroban Control Plane Smart Contracts (`contracts/soroban/`)
**Goal:** Modular, deep, Protocol 30-compliant Rust/Wasm contracts implementing Treasury, reusable Policy & Risk Passport, Async Saga Escrow, and Clearing Ledger.

Create Cargo workspace `contracts/soroban/Cargo.toml` (`soroban-sdk = "30.x"`, `overflow-checks = true`, release profile optimized for Wasm size):

1. **`crates/arbiter-common`** (shared library, no Wasm deployed)
   - `SagaState` enum: `IntentCreated`, `AuctionOpen`, `LegDispatched`, `Settled`, `TimedOut`, `Refunded`.
   - Error enum (explicit numeric codes shared with `packages/types`).
   - TTL helpers (`extend_instance`, `extend_persistent`, `extend_temp`) using Protocol 30 ledger constants.
   - Decimal normalization (`normalize_7_to_6`, `normalize_6_to_7`, `normalize_7_to_18`, `normalize_18_to_7`) with dust return value.
   - `MuxedAddress` / CAP-84 `W...` helpers & canonical domain hash builder for intent/bid/fill-proof verification.
   - Dual-side `PauseAndRateConfig` struct and sliding-window rate-limit check helper.
2. **`crates/policy-passport`** *(reusable by Arbiter AND external AI agents/bots)*
   - Per-user persistent storage key `Policy(Address)` (supports `G`/`C`/`W` owner & delegated agent keys with scoped expiry + nonce in Temporary storage).
   - Enforces:
     - `max_exposure_per_asset` (tracked against user exposure entry `Exposure(user, asset_id)`)
     - `max_trade_size`, `daily_volume_cap` (rate limit)
     - `max_slippage_bps`, `max_peg_drift_bps` (circuit breaker input verified against signed/oracle NAV snapshot age)
     - `approved_venues`, `approved_issuers`, `approved_chains`
     - `hitl_threshold_usd`: marks intent as requiring explicit owner signature before escrow dispatch
     - **Phase 4 hooks (feature-flagged / defaulted open for Phase 1 permissionless RWAs):** `compliance_mode` (`Permissionless` | `Permissioned`), `issuer_auth_contract`, SEP-8 / `AUTH_REQUIRED` / `AUTH_REVOCABLE` gating hook.
   - Public read/check entrypoint: `validate_intent(owner, caller, intent_summary, nav_snapshot) -> CheckResult` so external bots/agents can validate against a user's Policy & Risk Passport directly.
3. **`crates/treasury-vault`**
   - Custodies USDC (SAC) per user (`Balance(Address)` persistent entry) and supports CAP-84 `W...` virtual/muxed account attribution.
   - `deposit`, `withdraw` (with classic `G...` readiness noted in off-chain preflight), `lock_escrow(intent_id, user, amount)`, `release_escrow(intent_id, recipient, amount)`, `refund_escrow(intent_id, user, amount)`.
   - Yield adapter interface (`YieldAdapterClient`):
     - `park_idle(amount)` / `unwind(needed_amount)` invoked automatically when a trade requires more liquid USDC than sits unparked.
     - Ships with `crates/yield-adapter-mock` for M1/localnet; swap in live Stellar T-bill / MMF / Soroban lending adapter in M2.
   - Dual-side `pause` & `rate_limit` enforcement.
4. **`crates/clearing-ledger`**
   - Append/update-once immutable audit entries keyed individually by `IntentRecord(intent_id)` (no unbounded lists):
     - `intent_id`, `owner`, `dest_chain`, `asset_id`, `asset_provenance`, `amount_in_7d`, `benchmark_price`, `min_out`, `max_slippage_bps`
     - `gear` (`SolverAuction` | `DirectRoute`), `winning_solver`, `route_hash`, `fill_proof_hash`, `realized_out`, `fee_paid`, `dust_7d`
     - `timestamps` (open, dispatch, settle/refund)
   - Corporate actions keyed by `CorpAction(action_id)` + `PositionSnapshot`: supports `Split`, `Dividend`, `Rebase` adjustments recorded by authorized oracle/operator role with event emissions for the indexer.
   - Emits compact structured Soroban events for `apps/indexer`.
5. **`crates/intent-escrow`** *(Async Saga coordinator)*
   - Holds global dual-side `ParityConfig` (pause flags, rate limits, allowed destination chains, allowed messaging adapters, auction duration, min/max timeout).
   - Entrypoints strictly enforcing state transitions:
     - `create_intent(...)` → checks `policy-passport` (incl. HITL approval if above threshold), unwinds yield via `treasury-vault` if needed, locks USDC, writes `IntentCreated` + initial `clearing-ledger` entry.
     - `open_auction(intent_id, auction_deadline)` → `IntentCreated → AuctionOpen`.
     - `select_solver_and_dispatch(intent_id, solver_bid)` (Gear A) OR `dispatch_direct_route(intent_id, rail_params)` (Gear B) → `AuctionOpen → LegDispatched`. For Gear B on CCTP, invokes Stellar `TokenMessengerMinter` (domain `27`) burn or hands off approved amount to executor with strict deadline.
     - `settle_intent(intent_id, fill_proof)` → verifies proof via `messaging-adapter` (Axelar GMP in M1; LayerZero V2 / VIA Labs pluggable later) or Circle attestation hook, enforces `realized_out >= min_out` and replay nonce, releases escrow to solver (Gear A) or marks finalized (Gear B), updates `clearing-ledger` → `Settled`.
     - `timeout_intent(intent_id)` → permissionless after `deadline` while in `LegDispatched` → `TimedOut`.
     - `refund_intent(intent_id)` → releases escrowed USDC back to user's `treasury-vault` balance → `Refunded`.
   - `bump_intent_ttl(intent_id)` & `bump_instance()` entrypoints for the TTL keeper.
6. **`crates/messaging-adapter`**
   - Pluggable interface verifying inbound cross-chain fill proofs (source chain ID, source router address allowlist, payload hash, replay nonce in Temporary/Persistent storage) + emitting outbound command payloads.
   - Implementations: `MockVerifier` (tests) + **`AxelarGmpAdapter`** (M1 primary rail — works on Stellar Testnet & Base Sepolia with free faucets; interface stays rail-agnostic for LayerZero V2 / VIA Labs later).

**Testing & Exit Criteria:**
- Comprehensive Soroban unit + integration tests (`soroban-sdk` testutils) covering: happy-path Gear A & Gear B, timeout→refund, invalid state transitions, HITL gating, peg-drift circuit breaker, yield unwind, decimal rounding/dust, replay protection, CAP-84 `W...` addresses, pause/rate-limit parity, and explicit TTL extension assertions.
- All compiled `.wasm` artifacts verified **≤ 128 KiB** and deployed to Stellar Testnet; `packages/contracts-bindings` generated via `stellar contract bindings typescript`.

---

### Phase 2 — EVM Destination Execution Contracts (`contracts/evm/`)
**Goal:** Lightweight, gas-lean Solidity routers with strict dual-side parity, decimal normalization, and canonical fill proof return.

1. **Remove template files** (`Counter.sol`, `Counter.t.sol`, `Counter.s.sol`). Add OpenZeppelin contracts (Ownable2Step / AccessControl, Pausable, ReentrancyGuard, SafeERC20).
2. **`src/libraries/DecimalNorm.sol`**
   - Exact mirror of Rust `arbiter-common` rounding rules (6↔7, 7↔18, dust tracking).
3. **`src/interfaces/ISwapAdapter.sol` & `src/adapters/`**
   - `MockRwaSwapAdapter.sol` (deterministic testnet/local fills)
   - `UniswapV3Adapter.sol` (or venue-specific router adapter for deep local RWA/stable pools on Base/Arbitrum/Ethereum)
4. **`src/interfaces/IMessageBridge.sol` & `src/bridges/`**
   - Matches Soroban `messaging-adapter` rail (**Axelar GMP** in M1 via `AxelarExecutable`, keeping `IMessageBridge` pluggable for LayerZero V2 OApp / VIA Labs) encoding canonical `FillProof` struct (`intentId`, `destChain`, `tokenOut`, `amountIn6d`, `amountOutRaw`, `normalizedOut7d`, `dust`, `solver`, `timestamp`, `nonce`).
   - `src/CCTPReceiverHook.sol` (optional CCTP forwarder/receive helper to trigger atomic swap on USDC mint).
5. **`src/ArbiterDestRouter.sol`** *(Gear B direct route)*
   - Enforces dual-side parity: `paused`, per-asset pause, `perTxCap`, rolling `rateLimit`, `allowedVenues`, `allowedCallers`, `processedIntents[intentId]` replay guard.
   - `executeSwapAndProve(intentId, tokenIn, amountIn, tokenOut, minOut, venueAdapter, swapData, deadline)` → pulls USDC/USDT0, executes swap via adapter, verifies `amountOut >= minOut`, normalizes decimals, emits `FillExecuted`, dispatches `FillProof` back to Soroban via `IMessageBridge`.
6. **`src/SolverSettlementRouter.sol`** *(Gear A fast path)*
   - Lets competing solvers fill from their own destination inventory (`fillIntent(intentId, recipient, tokenOut, amountOut, minOut, deadline, quoteSig)`).
   - Transfers RWA directly to recipient, enforces `amountOut >= minOut` & replay guard, emits `SolverFillExecuted`, and sends the exact same canonical `FillProof` back to Soroban so `intent-escrow` releases escrowed USDC to the solver.
7. **`script/Deploy.s.sol` & Foundry test suite (`test/`)**
   - Unit, fuzz (decimal round-trips, slippage bounds), and invariant tests (no duplicate settlement, parity caps never exceeded).
   - Deploy to **Base Sepolia** (primary M1 target) + optional Arbitrum Sepolia / Ethereum Sepolia.

**Exit criteria:** `forge test` passes with fuzzing, deployed addresses & ABIs exported into `packages/config` and `packages/contracts-bindings`.

---

### Phase 3 — Shared TypeScript SDK (`packages/sdk` & `packages/ui`)
**Goal:** Single source of truth for interacting with Soroban Protocol 30, EVM routers, and decimal/address invariants across `api`, `agent`, `indexer`, and `web`.

1. **`packages/contracts-bindings`**
   - Automated script running `stellar contract bindings typescript` for deployed Soroban contracts + exporting typed `viem` ABIs from `contracts/evm/out/`.
2. **`packages/sdk`**
   - `StellarClient` wrapper over Protocol 30 RPC (`@stellar/stellar-sdk >= 17.4.0`), handling CAP-88 ms close times and CAP-84 `W...` strkey parsing/validation.
   - `preflightClassicAccount(address)`: checks existence, min XLM reserve, and trustline readiness for `G...` addresses.
   - `decimals.ts`: JS `bigint` exact mirror of `arbiter-common` / `DecimalNorm.sol` with shared golden test vectors across Rust, Solidity, and TypeScript.
   - `ArbiterClient`: typed methods for Treasury deposits/withdrawals, Policy Passport checks/updates, Intent building & simulation, Clearing Ledger queries, and WebSocket event subscription.
   - `EvmRouterClient`: `viem`-based helper for reading parity config, estimating gas, and simulating destination swaps.
3. **`packages/ui`**
   - Design tokens (dark terminal aesthetic, accessible contrast, monospace numeric tables).
   - Core components: `StrKeyBadge` (distinguishes `G`/`M`/`C`/`W` with copy & explorer link), `SagaStepper` (`INTENT_CREATED → AUCTION_OPEN → LEG_DISPATCHED → SETTLED` + `TIMED_OUT → REFUNDED`), `DecimalAmountInput`, `ProvenanceBadge` (`Canonical` / `Wrapped` / `Drifting`), `RiskCheckCard`.

**Exit criteria:** Shared golden test vectors verify identical decimal rounding across Rust, Solidity, and TypeScript; `packages/sdk` passes unit tests against mocked RPC.

---

### Phase 4 — Backend API & Database (`apps/api`)
**Goal:** Fast, typed gateway persisting read models, audit caches, solver bids, HITL approvals, and streaming live saga state to the terminal.

1. **Stack:** **NestJS** + TypeScript + **PostgreSQL + Prisma ORM** (Spring Boot-style architecture: modules, DI, controllers, services, guards, DTO validation via `class-validator` / Zod pipes, `@nestjs/websockets` gateway, `@nestjs/swagger` OpenAPI docs).
2. **Core Schema (`apps/api/prisma/schema.prisma`)**
   - `users` (supports `G...`/`C...`/`W...` addresses, auth nonces)
   - `policy_mirrors` (synced from Soroban + delegated external agent metadata)
   - `intents` (saga state, gear, benchmark route JSON, `min_out`, `deadline`, tx hashes for Stellar/CCTP/Msg/EVM, realized fill, dust, error reason)
   - `intent_events` (immutable timeline powering the Saga UI & reconciliation diffing)
   - `solver_registry` & `solver_bids` (signed quotes, bond/reputation metrics, latency, win rate)
   - `hitl_approvals` (pending approvals when intent exceeds `hitl_threshold_usd`)
   - `clearing_records` & `corporate_actions` (splits/dividends/rebasing)
   - `parity_snapshots` (latest Soroban vs. EVM pause/cap/rate-limit snapshots)
   - `ttl_registry` (tracked Soroban persistent/instance keys & expiry ledgers for keeper)
   - `rail_jobs` (idempotent outbox/job table for Gear A/B execution and retries)
3. **Auth & Security**
   - Wallet challenge-response login (Stellar SEP-10 / signed nonce; supports `G...` & smart contract signatures).
   - API keys (scoped, revocable) for external AI agents querying Policy Passports & submitting intents.
   - Strict CORS, rate limiting, structured logging (`pino`), OpenAPI schema generation.
4. **Endpoints**
   - `GET/POST /v1/auth/*`
   - `GET /v1/treasury/:address`, `POST /v1/treasury/tx/deposit|withdraw` (returns unsigned XDR for wallet signing)
   - `GET /v1/policy/:address`, `POST /v1/policy/check` (reusable Policy Passport endpoint for external bots!), `POST /v1/policy/tx/update`
   - `POST /v1/quotes/benchmark`, `POST /v1/intents/preview`, `POST /v1/intents` (builds unsigned escrow XDR), `GET /v1/intents`, `GET /v1/intents/:id`
   - `POST /v1/intents/:id/hitl-approve`
   - `POST /v1/solvers/register`, `POST /v1/solvers/bids` (signature-verified bids for Gear A), `GET /v1/solvers/stats`
   - `GET /v1/ledger`, `GET /v1/ledger/export?format=csv|json`, `GET /v1/corporate-actions`
   - `GET /v1/health/parity`, `GET /v1/health/ttl`, `GET /v1/health/rails`
   - `WS /v1/stream` (per-user & global intent/auction/parity/health events)

**Exit criteria:** Prisma migrations run cleanly via Docker Postgres, Swagger docs served at `/docs`, all DTOs validated with integration tests, WS gateway broadcasts saga transitions.

---

### Phase 5 — Off-Chain Agent & Router (`apps/agent`)
**Goal:** Autonomous execution brain that always owns route discovery, provenance/peg checks, Gear A auctions, and Gear B fallback routing.

1. **Quote Aggregation & Venue Scanner (`src/venues/`)**
   - Stellar venues: SDEX orderbooks + Soroban AMMs (e.g., Aquarius / Soroswap interfaces).
   - External venues: Base/Arbitrum/Ethereum DEX/RFQ quotes (mock + pluggable live aggregator e.g., 0x/1inch/Uniswap quoter).
   - Rail cost & ETA estimators: Circle CCTP (burn fee + attestation wait), LayerZero USDT0 (fallback for non-CCTP chains), destination gas oracle.
2. **Asset Provenance & Oracle/NAV Health (`src/risk/`)**
   - Registry mapping canonical issuer/contract address per chain vs. wrapped representations.
   - Oracle/NAV feed adapter comparing spot DEX price vs. reference NAV; computes `pegDriftBps` and flags circuit-breaker breach before signing/dispatching.
3. **Benchmark Route Calculator (`src/routing/`)**
   - Computes **net execution** score factoring price impact, bridge time, fees, and slippage.
   - Outputs deterministic `BenchmarkRoute` signed/hashed for Soroban `clearing-ledger`.
4. **Gear A — Solver Auction Orchestrator (`src/auction/`)**
   - Opens auction window on Soroban (`AUCTION_OPEN`), broadcasts intent RFQ via WebSocket/webhooks to registered solvers and pluggable intent-protocol adapters (`NEAR Intents` / `SODAX` interfaces).
   - Validates bids (signature, deadline, `out >= benchmark_out`, solver allowlist/bond), selects best valid bid before auction close, calls `select_solver_and_dispatch`.
5. **Gear B — Direct Routing Executor (`src/executor/`)**
   - Triggered automatically when auction closes without a beating bid.
   - Preflights `G...` recipient readiness (if applicable).
   - **Capital Rail:**
     - Primary: Circle CCTP on Stellar (domain `27`) → poll Circle Iris attestation API → submit mint on destination chain.
     - Secondary: LayerZero USDT0 adapter for chains outside CCTP coverage.
   - **Messaging Rail:** Dispatches destination swap instruction / verifies return fill proof (LayerZero V2 / Axelar GMP / VIA Labs).
   - **Timeout Guardian:** Watches `deadline` on `LEG_DISPATCHED` intents and calls `timeout_intent` + `refund_intent` automatically when no proof arrives.
6. **Optional NL Intent Composer (`src/copilot/`)**
   - Translates plain-English orders (e.g., *"Buy $500 of AAPLx on Base under 50 bps slippage"*) into structured draft intents — **never bypasses** Policy Passport, benchmark checks, or wallet signing.
7. **Idempotency & Resilience**
   - Leases jobs from `rail_jobs` DB table with exponential backoff, idempotency keys per `(intent_id, step)`, and graceful shutdown.

**Exit criteria:** Full automated dry-run & testnet execution of both Gear A (mock solver beating benchmark) and Gear B (CCTP + destination swap + fill proof → `SETTLED`), plus forced timeout → `REFUNDED`.

---

### Phase 6 — Reconciliation Indexer & TTL Keeper (`apps/indexer`)
**Goal:** Zero silent UI/portfolio drift across asynchronous 30s–5min cross-chain sagas, plus proactive Soroban storage liveness.

1. **Stellar Protocol 30 Watcher (`src/watchers/stellar.ts`)**
   - Polls RPC v30 events for `treasury-vault`, `policy-passport`, `intent-escrow`, `clearing-ledger`.
   - Decodes CAP-88 millisecond close times and CAP-84 `W...` muxed contract addresses.
2. **EVM Watcher (`src/watchers/evm.ts`)**
   - Watches `FillExecuted` / `SolverFillExecuted` / pause & rate-limit config events on destination chains via `viem` with confirmation depth & reorg handling.
3. **Attestation & Messaging Rail Poller (`src/watchers/rails.ts`)**
   - Polls Circle Iris attestation API, LayerZero Scan / Axelarscan / VIA Labs relayer API for in-flight intents; updates granular sub-step status (`BURN_CONFIRMED`, `ATTESTATION_READY`, `MINTED`, `SWAPPED`, `PROOF_IN_TRANSIT`).
4. **Reconciler & Drift Detector (`src/reconciler.ts`)**
   - Compares on-chain canonical state vs. Postgres read models and flags mismatches.
   - Compares Soroban vs. EVM `ParityConfig` snapshots and emits `PARITY_DRIFT` alerts.
5. **Soroban TTL Keeper (`src/keeper/ttl.ts`)**
   - Scans `ttl_registry` for instance/persistent keys approaching the Protocol 30 min TTL threshold and submits `extend_ttl` / `bump_*` transactions before archival risk.
6. **Corporate Actions & Yield Accrual Sync**
   - Indexes split/dividend/rebase events and updates user portfolio valuations cleanly.

**Exit criteria:** Killing/restarting `apps/indexer` mid-flight cleanly catches up from cursor checkpoints with zero duplicate or missed saga transitions; TTL keeper bumps test keys.

---

### Phase 7 — Frontend Trading Terminal (`apps/web`)
**Goal:** Clean, high-trust institutional/agentic terminal in Next.js App Router wired to real wallet signing, live WebSocket sagas, and `packages/ui`.

1. **Wallet & App Shell**
   - Next.js App Router + Tailwind + `packages/ui` + TanStack Query + WS client.
   - Stellar wallet integration (Freighter / Stellar Wallets Kit) supporting `G...`, `C...`, and CAP-84 `W...` display/routing; optional EVM wallet for solver/testing panels.
   - Global top bar: Network selector, dual-side Parity status pill, live active-saga drawer badge.
2. **Pages & Key Flows**
   - **`/terminal` (Trade & Agent Console):** Structured order ticket + optional NL command bar; live benchmark route breakdown (Stellar leg → rail → destination swap, fees, ETA); asset provenance & oracle/NAV peg-drift badge; Policy Passport live preflight checklist; Gear A (auction countdown + live solver bids) vs. Gear B (direct fallback) visibility; HITL approval modal when threshold exceeded; real-time Async Saga tracker showing Iris/relayer sub-steps.
   - **`/treasury` (Vaults & Yield):** Liquid vs. yield-parked USDC breakdown, deposit/withdraw modal (unsigned XDR → Freighter sign), pending yield unwinds, `W...` virtual/muxed account attribution view.
   - **`/policy` (Policy & Risk Passport):** Visual builder for exposure caps, trade/daily limits, slippage, peg-drift circuit breaker, approved venues/issuers, HITL threshold; delegated external AI agent key management & instant revocation; Phase 2 compliance toggle preview (`AUTH_REQUIRED` / SEP-8, clearly badged as Roadmap/M4).
   - **`/ledger` (Clearing Ledger & Audit):** Filterable immutable table of every intent (benchmark vs. realized fill, savings vs. benchmark, winning solver/route, fill proof links, dust), corporate actions tab (splits/dividends/rebasing), CSV/JSON export.
   - **`/solvers` (Auctions & System Health):** Live auction feed, solver leaderboard/fill reliability, rail latency chart, Soroban vs. EVM dual-side parity matrix, Soroban TTL expiry monitor.
   - **`/passport` (External Agent Playground):** Interactive tester showing how external bots/agents query a user's Policy & Risk Passport via API or on-chain call.

**Exit criteria:** Full user journey works in browser against Testnet (deposit USDC → configure Policy Passport → submit trade → watch live Gear A/B Saga settle → inspect Clearing Ledger → trigger/observe timeout refund).

---

### Phase 8 — End-to-End Verification, Security Hardening & Rollout
**Goal:** Prove invariants across the full async cross-chain loop before production.

1. **Test Scenarios (automated E2E matrix on Testnet / localnet + Anvil)**
   - **S1:** Direct Gear B happy path: Stellar USDC → `intent-escrow` → CCTP (domain `27`) → Iris → Base Sepolia swap → fill proof → `SETTLED`.
   - **S2:** Gear A solver auction: competing solver beats benchmark → fills from inventory → fill proof → Soroban pays solver & records savings.
   - **S3:** Timeout & auto-refund: suppress fill proof past deadline → `TIMED_OUT` → `REFUNDED` returns exact escrowed USDC.
   - **S4:** Risk gates: trade rejected for exposure cap, slippage breach, peg-drift circuit breaker, unapproved venue; HITL pause holds intent until owner signature.
   - **S5:** Classic `G...` readiness failure: unfunded account / missing trustline caught cleanly before dispatch.
   - **S6:** Yield unwind: trade larger than liquid USDC triggers automatic unwind from `yield-adapter` before locking escrow.
   - **S7:** Dual-side parity pause: pausing EVM router alerts indexer & halts Soroban outbound dispatch.
   - **S8:** CAP-84 `W...` muxed contract address & Protocol 30 CAP-88 ms timestamp round-trip from contract → indexer → API → UI.
2. **Security & Audit Checklist**
   - Formal review of replay protection, reentrancy/CPI safety, signer rotation, admin multisig/timelock, dual-side emergency pause drill.
   - Load/stress test API, indexer catch-up, and concurrent intents.
   - Runbook covering stuck CCTP/messaging relay recovery, manual refund procedure, TTL emergency bump, and key rotation.

---

## 5. Mapping to the 4 Milestones

| Milestone | Scope Included | Done When |
|---|---|---|
| **M1 — Core Loop** | Phases 0, 1 (core Vault + Policy + Escrow + Ledger + Mock Yield + `AxelarGmpAdapter`), 2 (`ArbiterDestRouter` on Base Sepolia), 3 (SDK), minimal NestJS `api` + `agent` (Gear B) + `indexer` + `web` `/terminal` | End-to-end direct route settles AND times out/refunds cleanly on Testnet |
| **M2 — Treasury & Routing** | Real Stellar yield adapter unwinding, SDEX/Soroban AMM + external DEX/RFQ quote aggregation, `/treasury` UI, benchmark route optimizer | Idle USDC auto-unwinds and benchmark beats naive single-venue quotes |
| **M3 — Solver Auction & Audit Ledger** | `SolverSettlementRouter`, Gear A live auctions + external solver API (+ NEAR Intents / SODAX adapter hooks), peg-drift/provenance circuit breakers, corporate actions, `/ledger` & `/solvers` UI, LayerZero USDT0 secondary rail | Solvers compete live against benchmark; full audit & parity dashboards green |
| **M4 — Permissioned RWAs** | Flip on `AUTH_REQUIRED` / `AUTH_REVOCABLE` / clawback / SEP-8 compliance gating inside `policy-passport` and issuer flows | Permissioned asset trades blocked without compliance approval and allowed with it |

---

## 6. Locked-In Decisions

| # | Decision | Choice | Notes |
|---|---|---|---|
| 1 | **Primary messaging rail (M1)** | **Axelar GMP** | Verified free-testnet support on Stellar Testnet & Base Sepolia (no mainnet funds required). Kept behind `messaging-adapter` / `IMessageBridge` so LayerZero V2 (+ USDT0) drops in cleanly later. |
| 2 | **Primary EVM destination (M1)** | **Base Sepolia** | Low gas, Circle CCTP + Axelar GMP testnet support. |
| 3 | **Backend stack** | **NestJS + Prisma + PostgreSQL** | Spring Boot-style modules, DI, controllers, services, guards, DTOs, `@nestjs/websockets`, `@nestjs/swagger`. |
| 4 | **M1 yield source** | **`yield-adapter-mock`** *(default)* | Swap in a live Stellar T-bill / MMF / lending protocol in M2 (let me know if you want a live testnet protocol in M1 instead). |
| 5 | **Repo cleanup** | **Keep `Project_Summary.md` untouched** | Do **not** deduplicate `Project_Summary.md`. Flatten nested `contracts/evm/.git` during Phase 0. |
