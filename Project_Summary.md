 PROJECT SUMMARY — FINAL




Arbiter — Engineering Architecture & Scope Brief
1. Product Mission (The North Star)
Arbiter is an agentic cross-chain trading terminal and clearing layer for tokenized assets (RWAs).

What it IS: A system where autonomous agents execute hard, multi-step workflows—quote discovery, peg/oracle checks, cross-chain routing, policy validation, and async settlement—while leaving tokenized assets on their native chains where deep liquidity already exists.
What it IS NOT:
Not a chatbot wrapper bolted onto a DEX.
Not a custom bridge or wrapped-asset issuer (we do not wrap tokenized stocks onto Stellar).
Not a single-block HFT/flash-loan arbitrage engine.
Asset Sequencing:

Phase 1 (Launch): Permissionless RWAs (e.g., freely transferable tokenized equities), removing KYC/allowlist blockers so agents can route and settle autonomously.
Phase 2 (Roadmap): Permissioned RWAs, gated inside the Soroban policy layer using Stellar’s native compliance primitives (AUTH_REQUIRED, AUTH_REVOCABLE, clawbacks, SEP-8 approval flows).
2. System Topology: Stellar as Clearinghouse, Treasury & Policy Hub
Stellar (Soroban) is the economic and trust hub; external chains (Ethereum, Base, Arbitrum, Solana) are the execution venues.

Layer
Where It Lives
Core Responsibility
1. Treasury Vaults
Stellar (Soroban)
Holds user capital (USDC). Parks idle cash in native Stellar yield (tokenized T-bills / Soroban lending) and unwinds automatically when a cross-chain trade fires.
2. Policy & Risk Engine
Stellar (Soroban)
Enforces hard guardrails before funds move: max exposure per asset, slippage caps, peg-drift circuit breakers, approved venues/issuers, and human-in-the-loop thresholds.
3. Clearing Ledger
Stellar (Soroban)
Immutable audit trail recording intent IDs, quote benchmarks, winning solver/route, fill proofs, fees, and corporate actions (splits/dividends).
4. Agent & Router
Off-chain service
Scans SDEX, Soroban AMMs, bridges, and destination DEX/RFQ venues. Checks oracle/NAV health, computes the benchmark route, dispatches intents, and tracks in-flight cross-chain state.
5. Execution Venues
EVM L2s / Solana
Lightweight destination routers that accept USDC, execute swaps on deep local pools, and return fill proofs.
3. Hybrid Execution Flow (Two-Gear Routing)
The agent always owns route discovery and risk checks; solvers simply compete to beat its benchmark.

Preflight & Benchmark:
Agent checks user policy on Soroban, verifies target asset peg/oracle health (canonical vs. wrapped), and calculates a baseline direct route (including bridge time, destination gas, and slippage).
Intent Creation & Escrow (Soroban):
Unwind yield if needed, lock USDC in Soroban escrow, and emit a signed intent (min_out, deadline, max_slippage, benchmark_price).
Gear A — Solver Auction (Primary Fast Path):
Competing solvers/market makers bid to fill the order out of their own destination-chain inventory.
If a solver beats the agent's benchmark, they fill on the destination chain; Soroban releases escrowed USDC upon receiving the cross-chain fill proof.
Gear B — Direct Routing (Guaranteed Fallback):
If no solver beats the benchmark before the auction window closes, the agent executes the hop sequence itself:
Capital Rail: Native USDC burn-and-mint via Circle CCTP (live on Stellar mainnet since May 2026).
Messaging Rail: Cross-chain command/proof dispatch (LayerZero V2, Axelar GMP, or VIA Labs).
Destination Swap: Swap USDC → target tokenized asset on the destination chain and send confirmation back to Soroban.
4. Mandatory State Machine (Async Saga)
Because cross-chain execution is asynchronous (30 seconds to several minutes), no component may assume single-block atomicity. Every trade must be tracked as an explicit state machine in Soroban:

INTENT_CREATED → AUCTION_OPEN → LEG_DISPATCHED → SETTLED
[12/23/26 5:57 PM] ~Landry: Failure / Timeout Branch: LEG_DISPATCHED → TIMED_OUT → REFUNDED (time-bounded escrow releases funds back to the user's Stellar treasury automatically if no fill proof arrives before deadline).
Reconciliation: Off-chain indexer polls both source/destination chains and messaging APIs (e.g., Circle Iris attestation / relayer status) to prevent UI state drift while trades are in flight.
5. Non-Negotiable Technical Guardrails (Soroban & Cross-Chain)
The team must design around these exact protocol constraints from day one:

Soroban Storage TTL & Archival:
Reading or writing an entry does not automatically extend its TTL on Stellar.
Explicitly call extend_ttl for Instance and Persistent entries (user vaults, policy configs, open intents). Remember: mainnet max entry TTL is ~180 days (3,110,400 ledgers) and minimum persistent TTL is ~120 days (2,073,600 ledgers).
Use Temporary storage only for ephemeral data (nonces, short-lived quotes/signatures).
Soroban Per-Transaction Limits (Mainnet, Protocol 30):
Stay well inside 400M CPU instructions, 40 MiB memory, 400 footprint entries, 200 disk-read/write entries, and 64 KiB max contract data entry size.
Design rule: Never store arrays of all users or unbounded intent histories in a single key. Use one persistent entry per user / per intent ID, and run heavy multi-hop routing off-chain.
Decimal Normalization:
Stellar native/SAC assets use 7 decimals; EVM assets typically use 6 or 18 decimals. Normalize strictly at the contract boundary and define explicit dust/rounding handling so inbound/outbound amounts never drift or fail invariants.
Stellar Account & Asset Readiness:
Before dispatching any inbound transfer to a classic G... address, preflight checks must verify the account exists, meets minimum XLM reserve, and holds the required trustline.
Dual-Side Parity:
Keep rate limits, pause flags, and permission checks symmetric between Soroban (Rust/Wasm) and destination routers (Solidity) so an outbound leg cannot succeed while an inbound proof is blocked.
6. Recommended Build Sequence
Do not build everything in parallel before proving a round-trip:
Milestone 1 (Core Loop): Soroban Vault + Policy + Saga State Machine + off-chain agent executing a single end-to-end direct route (Stellar USDC → Circle CCTP → EVM swap → fill proof → SETTLED / REFUNDED on Soroban).
Milestone 2 (Treasury & Routing): Add idle USDC yield unwinding on Stellar + venue-aware quote aggregation (SDEX/Soroban AMMs vs. external DEX/RFQ).
Milestone 3 (Solver Auction & Audit Ledger): Open the signed-intent auction layer to external solvers, add representation/peg-drift circuit breakers, and finalize corporate-action accounting.
Milestone 4 (Permissioned RWAs): Turn on Stellar native compliance gating (AUTH_REQUIRED / SEP-8) inside the Soroban policy engine.
[12/23/26 6:02 PM] ~Landry: Some things were left out, but can be merged, Here: 




2. System Topology: Stellar as Control Plane, Clearinghouse & Treasury
Stellar (Soroban) remains the control plane, economic hub, and trust layer; external chains (Ethereum, Base, Arbitrum, Solana) are the execution venues.
Layer
Where It Lives
Core Responsibility
1. Treasury Vaults
Stellar (Soroban)
Holds user capital (USDC). Parks idle cash in native Stellar yield (tokenized T-bills / money market funds / Soroban lending) and unwinds automatically when a cross-chain trade fires.
2. Policy & Risk Passport
Stellar (Soroban)
Reusable smart-account guardrail (accessible by Arbiter and external AI agents/bots): enforces max asset exposure, slippage caps, peg-drift circuit breakers, approved venues/issuers, and human-in-the-loop thresholds.
3. Clearing Ledger
Stellar (Soroban)
Immutable audit trail recording intent IDs, quote benchmarks, winning solver/route, fill proofs, fees, and corporate actions (splits/dividends/rebasing).
4. Agent & Router
Off-chain service
Scans SDEX, Soroban AMMs, bridges, and destination DEX/RFQ venues. Checks oracle/NAV health and asset provenance (canonical vs. wrapped), computes the benchmark route, dispatches intents, and tracks in-flight state.
5. Execution Venues
EVM L2s / Solana
Lightweight destination routers that accept USDC/USDT0, execute swaps on deep local pools, and return fill proofs.
3. Hybrid Execution Flow (Two-Gear Routing)
The agent always owns route discovery and risk checks; solvers simply compete to beat its benchmark.
Preflight & Benchmark: Agent verifies user policy on Soroban, checks canonical vs. wrapped provenance and oracle/NAV peg drift, and computes a baseline direct route factoring in net execution (price impact + bridge time + fees).
Intent Creation & Escrow (Soroban): Unwind yield if needed, lock USDC in Soroban escrow, and emit a signed intent (min_out, deadline, max_slippage, benchmark_price).
Gear A — Solver Auction (Primary Fast Path): Competing solvers/market makers (or intent protocols such as NEAR Intents / SODAX) bid to fill out of their own destination-chain inventory. If a solver beats the benchmark, they fill on the destination chain and Soroban releases escrowed funds upon fill proof.
Gear B — Direct Routing (Guaranteed Fallback): If no solver beats the benchmark before the auction closes, the agent executes the hops itself:
Capital Rails: Native USDC burn-and-mint via Circle CCTP (live on Stellar mainnet since May 2026), plus LayerZero (USDT0) for chains CCTP doesn't cover.
Messaging Rails: Bidirectional contract command/proof dispatch (LayerZero V2, Axelar GMP, or VIA Labs — mainnet live for Soroban–Ethereum).
Destination Swap: Swap into the target tokenized asset on the native chain and return confirmation to Soroban.
4. Mandatory State Machine (Async Saga)
Because cross-chain execution is asynchronous (30 seconds to several minutes), no component may assume single-block atomicity.
INTENT_CREATED → AUCTION_OPEN → LEG_DISPATCHED → SETTLED
Failure / Timeout Branch: INTENT_CREATED/AUCTION_OPEN -> TIMED_OUT -> REFUNDED after fill_deadline with no grace; LEG_DISPATCHED -> TIMED_OUT -> REFUNDED after refund_deadline (fill_deadline + refund_grace). Refund grace is admin-configured (bounded to 15 minutes–7 days, testnet default 6 hours) and stored per intent so config changes do not alter open intents. Skipping destination swaps close to the deadline and an in-flight amount cap are not built yet.

Phase 3 requirements:
- Confirming create_intent must overwrite the API's provisional DB fill/refund deadlines from on-chain get_intent (the source of truth), and routers must receive the on-chain fill_deadline_sec as deadlineSec.
- Guardian shortlist rows whose get_intent returns null or whose timeout/refund keeps failing must back off or be flagged so they cannot occupy the 25-entry guardian batch indefinitely.
- Execution must read the destination token from the on-chain intent; the API and agent must not independently choose it.
Reconciliation: Off-chain indexer polls both chains and messaging/attestation APIs (e.g., Circle Iris attestation, LayerZero Scan, relayer status) so UI portfolio state never silently drifts.
5. Non-Negotiable Technical Guardrails (Protocol 30)
Protocol 30 SDK & W Addresses: Upgrade all SDKs and XDR decoders to Protocol 30 (mainnet live November 23, 2026) due to CAP-88 ledger header changes, and support muxed contract W strkey addresses (CAP-84) anywhere addresses are parsed, validated, stored, or displayed.
Soroban Storage TTL & Archival: Reading/writing does not extend TTL. Explicitly call extend_ttl for Instance and Persistent entries. Mainnet settings: max entry TTL 3,110,400 ledgers (~180 days), min persistent/instance TTL 2,073,600 ledgers (~120 days), min temporary TTL 17,280 ledgers (~1 day).
[12/23/26 6:02 PM] ~Landry: Soroban Resource & Size Caps: Stay within 400M CPU instructions, 40 MiB memory, 400 footprint entries, 200 disk-read/write entries, 250 bytes max key size, 64 KiB max contract data entry size, and 128 KiB max Wasm code size. Store one persistent entry per user / per intent ID (no unbounded arrays); keep heavy multi-hop routing off-chain.
Decimal Normalization: Normalize strictly between 7-decimal Stellar native/SAC assets and 6- or 18-decimal EVM tokens with explicit rounding/dust handling.
Stellar Account & Asset Readiness: Preflight checks must verify any classic G... recipient exists, holds minimum XLM reserves, and has the required trustline before dispatching inbound transfers.
Dual-Side Parity: Keep rate limits, pause flags, and permission checks symmetric between Soroban (Rust/Wasm) and destination routers (Solidity).
6. Recommended Build Sequence
Milestone 1 (Core Loop): Soroban Vault + Policy + Saga State Machine + off-chain agent executing one end-to-end direct route (Stellar USDC → Circle CCTP → EVM swap → fill proof → SETTLED / REFUNDED).
Milestone 2 (Treasury & Routing): Add idle USDC yield unwinding on Stellar + venue-aware quote aggregation (SDEX/Soroban AMMs vs. external DEX/RFQ).
Milestone 3 (Solver Auction & Audit Ledger): Open signed-intent auctions to external solvers, add canonical/peg-drift circuit breakers, and finalize corporate-action accounting.
Milestone 4 (Permissioned RWAs): Turn on Stellar native compliance gating (AUTH_REQUIRED / SEP-8) inside the reusable Soroban Policy & Risk Passport.



Soroban Resource & Size Caps: Stay within 400M CPU instructions, 40 MiB memory, 400 footprint entries, 200 disk-read/write entries, 250 bytes max key size, 64 KiB max contract data entry size, and 128 KiB max Wasm code size. Store one persistent entry per user / per intent ID (no unbounded arrays); keep heavy multi-hop routing off-chain.
Decimal Normalization: Normalize strictly between 7-decimal Stellar native/SAC assets and 6- or 18-decimal EVM tokens with explicit rounding/dust handling.
Stellar Account & Asset Readiness: Preflight checks must verify any classic G... recipient exists, holds minimum XLM reserves, and has the required trustline before dispatching inbound transfers.
Dual-Side Parity: Keep rate limits, pause flags, and permission checks symmetric between Soroban (Rust/Wasm) and destination routers (Solidity).
6. Recommended Build Sequence
Milestone 1 (Core Loop): Soroban Vault + Policy + Saga State Machine + off-chain agent executing one end-to-end direct route (Stellar USDC → Circle CCTP → EVM swap → fill proof → SETTLED / REFUNDED).
Milestone 2 (Treasury & Routing): Add idle USDC yield unwinding on Stellar + venue-aware quote aggregation (SDEX/Soroban AMMs vs. external DEX/RFQ).
Milestone 3 (Solver Auction & Audit Ledger): Open signed-intent auctions to external solvers, add canonical/peg-drift circuit breakers, and finalize corporate-action accounting.
Milestone 4 (Permissioned RWAs): Turn on Stellar native compliance gating (AUTH_REQUIRED / SEP-8) inside the reusable Soroban Policy & Risk Passport.