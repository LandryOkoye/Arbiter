import Link from "next/link";
import { AsciiFooterMatrix, AsciiHalftoneField } from "@/components/AsciiCanvas";
import {
  ArbiterMark,
  IconArrowRight,
  IconArrowUpRight,
  IconShield,
  IconTerminal,
} from "@/components/Icons";
import { ControlPlaneStage } from "@/components/LandingInteractive";

const ECO_ROWS = [
  {
    title: "Control Plane & Custody",
    sub: "Economic hub, smart-account policy enforcement, and native USDC settlement.",
    items: [
      { code: "SRB", name: "Stellar Soroban" },
      { code: "P30", name: "Protocol 30" },
      { code: "CCTP", name: "Circle CCTP" },
      { code: "FRT", name: "Freighter Wallet" },
    ],
  },
  {
    title: "Messaging & Attestation",
    sub: "Bidirectional command dispatch, cross-chain fill proofs, and reconciliation.",
    items: [
      { code: "AXL", name: "Axelar GMP" },
      { code: "LZ2", name: "LayerZero V2" },
      { code: "VIA", name: "VIA Labs" },
      { code: "IRS", name: "Circle Iris" },
    ],
  },
  {
    title: "Execution Venues & RWAs",
    sub: "Assets remain on native chains where deep institutional liquidity already clears.",
    items: [
      { code: "BASE", name: "Base Sepolia" },
      { code: "UNI", name: "Uniswap V3" },
      { code: "BCK", name: "bAAPL / bCSPX" },
      { code: "SDX", name: "SDEX & AMMs" },
    ],
  },
];

const LEDGER_PREVIEW = [
  { id: "0x9f21…c801", asset: "bAAPL", rail: "solver-alpha", amount: "$5,000.00", status: "Settled", cls: "ok" },
  { id: "0x3c10…a4f2", asset: "bCSPX", rail: "arbiter-direct-cctp", amount: "$1,000.00", status: "Dispatched", cls: "warn" },
  { id: "0x4e88…d310", asset: "bCSPX", rail: "near-intents-adapter", amount: "$3,200.00", status: "Settled", cls: "ok" },
  { id: "0x7b04…99e8", asset: "bAAPL", rail: "timeout-guard", amount: "$2,500.00", status: "Refunded", cls: "bad" },
];

export default function LandingPage() {
  return (
    <div className="landing-root">
      {/* Top Navigation */}
      <header className="lp-nav-wrap">
        <nav className="lp-nav" aria-label="Primary navigation">
          <Link href="/" className="lp-brand">
            <ArbiterMark size={20} />
            <span>Arbiter</span>
          </Link>
          <div className="lp-nav-links">
            <a href="#architecture">Architecture</a>
            <a href="#settlement">Settlement</a>
            <a href="#guardrails">Guardrails</a>
            <a href="#ecosystem">Ecosystem</a>
          </div>
          <div className="lp-nav-actions">
            <Link href="/ledger" className="lp-ghost-link">
              Ledger
            </Link>
            <Link href="/terminal" className="lp-btn-black">
              Open Terminal
            </Link>
          </div>
        </nav>
      </header>

      {/* Hero Section with Architectural Node Trace Diagram */}
      <section className="lp-hero">
        <svg
          className="lp-hero-traces"
          viewBox="0 0 1440 600"
          fill="none"
          preserveAspectRatio="xMidYMid slice"
          aria-hidden="true"
        >
          {/* Left trace network */}
          <path
            d="M0 105 H280 C340 105 350 170 430 170 H575 C620 170 630 198 630 245"
            stroke="rgba(17,17,16,0.12)"
            strokeWidth="1.1"
          />
          <path
            d="M0 455 H310 C380 455 390 385 460 385 H590 C625 385 640 365 640 340"
            stroke="rgba(17,17,16,0.11)"
            strokeWidth="1.1"
          />
          {/* Right trace network */}
          <path
            d="M1440 120 H1120 C1050 120 1030 185 960 185 H855 C815 185 800 212 800 250"
            stroke="rgba(17,17,16,0.12)"
            strokeWidth="1.1"
          />
          <path
            d="M1440 445 H1145 C1065 445 1045 380 975 380 H845 C812 380 800 355 800 330"
            stroke="rgba(17,17,16,0.11)"
            strokeWidth="1.1"
          />
          {/* Subtle node dots */}
          <circle cx="280" cy="105" r="3" fill="#111110" />
          <circle cx="430" cy="170" r="2.5" fill="rgba(17,17,16,0.35)" />
          <circle cx="310" cy="455" r="2.8" fill="#ff641a" />
          <circle cx="1120" cy="120" r="3" fill="#111110" />
          <circle cx="960" cy="185" r="2.5" fill="#ff641a" />
          <circle cx="1145" cy="445" r="2.8" fill="#111110" />
        </svg>

        {/* Floating architectural node labels */}
        <span className="lp-hero-node-pill" style={{ top: 92, left: "13%" }}>
          Policy Passport
        </span>
        <span className="lp-hero-node-pill" style={{ top: 106, right: "14%" }}>
          Circle CCTP · D27
        </span>
        <span className="lp-hero-node-pill" style={{ bottom: 132, left: "10%" }}>
          Soroban Escrow
        </span>
        <span className="lp-hero-node-pill" style={{ bottom: 132, left: "24%" }}>
          CAP-84 W-Acct
        </span>
        <span className="lp-hero-node-pill" style={{ bottom: 138, right: "22%" }}>
          Axelar GMP
        </span>
        <span className="lp-hero-node-pill" style={{ bottom: 138, right: "9%" }}>
          Base Sepolia
        </span>

        <div className="lp-hero-inner">
          <div className="lp-hero-stage">
            <h1 className="lp-hero-word left">ROUTE. CLEAR.</h1>
            <div className="lp-hero-emblem-shell">
              <div className="lp-hero-emblem-inner">
                <ArbiterMark size={68} />
              </div>
            </div>
            <p className="lp-hero-word right" aria-hidden="true">
              SETTLE. PROVE.
            </p>
          </div>

          <p className="lp-hero-sub">
            Arbiter is the agentic cross-chain clearinghouse for tokenized assets.
            Stellar Soroban enforces policy and escrow while execution settles natively
            where deep liquidity lives.
          </p>

          <div className="lp-hero-cta-row">
            <Link href="/terminal" className="lp-chip-btn dark">
              <span className="lp-chip-icon orange">
                <IconTerminal size={14} />
              </span>
              <span>Launch Terminal</span>
            </Link>
            <a href="#architecture" className="lp-chip-btn light plain">
              <span>Read Architecture</span>
            </a>
          </div>
        </div>
      </section>

      {/* 4-Column Hairline Trust / Telemetry Strip */}
      <section className="lp-trust-strip" aria-label="Protocol metrics">
        <div className="lp-trust-cell">
          <span className="lp-trust-eyebrow">Gear B Direct Rail</span>
          <div className="lp-trust-num">~60s</div>
          <p className="lp-trust-desc">End-to-end native USDC settlement via Circle CCTP + Axelar GMP</p>
        </div>
        <div className="lp-trust-cell">
          <span className="lp-trust-eyebrow">Gear A Auctions</span>
          <div className="lp-trust-num">97.7%</div>
          <p className="lp-trust-desc">Solver win rate beating benchmark routes before fallback triggers</p>
        </div>
        <div className="lp-trust-cell">
          <span className="lp-trust-eyebrow">Asset Model</span>
          <div className="lp-trust-num">0%</div>
          <p className="lp-trust-desc">Wrapped-token bridge custody — RWAs remain canonical on native chains</p>
        </div>
        <div className="lp-trust-cell">
          <span className="lp-trust-eyebrow">Protocol 30 Ready</span>
          <p className="lp-trust-desc" style={{ fontSize: 13, color: "var(--ink)" }}>
            Test agent policies, peg-drift circuit breakers, and CAP-84 routing in our sandbox.
          </p>
          <Link
            href="/passport"
            className="lp-chip-btn light"
            style={{ width: "fit-content", paddingRight: 16 }}
          >
            <span className="lp-chip-icon black">
              <IconArrowRight size={13} />
            </span>
            <span>Open Playground</span>
          </Link>
        </div>
      </section>

      {/* Editorial Section + Interactive Dotted ASCII Point-Cloud */}
      <section id="architecture" className="lp-section">
        <div className="lp-container">
          <div className="lp-editorial-grid">
            <div className="lp-editorial-copy">
              <div>
                <h2 className="lp-h2">
                  Introducing Arbiter
                  <br />
                  <span className="muted-tone">A clearing layer built for</span>
                  <br />
                  autonomous RWA execution
                </h2>
              </div>
              <div style={{ maxWidth: 360 }}>
                <p style={{ fontSize: 13.5, lineHeight: 1.6, color: "var(--ink-soft)", margin: "0 0 20px" }}>
                  Agents verify provenance, peg drift, and smart-account guardrails on Stellar
                  before locking USDC in time-bounded escrow. Solvers compete to fill —
                  or Arbiter routes directly on guaranteed rails.
                </p>
                <Link href="/treasury" className="lp-chip-btn light">
                  <span className="lp-chip-icon black">
                    <IconArrowRight size={13} />
                  </span>
                  <span>Explore Treasury</span>
                </Link>
              </div>
            </div>
            <div className="lp-ascii-panel">
              <AsciiHalftoneField variant="light" density={12} seed={3} />
              <span className="lp-ascii-caption">Interactive topology · Move cursor</span>
            </div>
          </div>
        </div>
      </section>

      {/* Two-Up Deep Obsidian Feature Cards */}
      <section className="lp-section compact" style={{ paddingTop: 0 }}>
        <div className="lp-container">
          <div className="lp-section-head-split">
            <h2 className="lp-h2">
              Execute every trade natively,
              <br />
              <span className="muted-tone">and prove every leg on-chain</span>
            </h2>
            <p className="lp-lead">
              A deterministic control plane uniting Stellar Soroban custody, off-chain
              quote discovery, and asynchronous cross-chain clearing.
            </p>
          </div>

          <div className="lp-two-dark">
            <article className="lp-dark-feature">
              <div className="lp-dark-feature-bg">
                <AsciiHalftoneField variant="dark" density={15} seed={7} />
              </div>
              <div className="lp-dark-feature-top">
                <span className="lp-eyebrow-mono">Gear A & Gear B</span>
                <span className="mono" style={{ fontSize: 11, color: "#ff8547" }}>
                  01 / ROUTING
                </span>
              </div>
              <div className="lp-dark-feature-bottom">
                <div>
                  <h3>
                    Two-Gear
                    <br />
                    Routing
                  </h3>
                  <Link href="/terminal" className="lp-chip-btn on-dark">
                    <span className="lp-chip-icon orange">
                      <IconArrowUpRight size={13} />
                    </span>
                    <span>Open Terminal</span>
                  </Link>
                </div>
                <p>
                  Competing solvers bid out of destination-chain inventory to beat the
                  agent&apos;s benchmark. If no bid clears before the auction window closes,
                  Circle CCTP + Axelar GMP execute guaranteed fallback automatically.
                </p>
              </div>
            </article>

            <article className="lp-dark-feature">
              <div className="lp-dark-feature-bg">
                <AsciiHalftoneField variant="dark" density={15} seed={11} />
              </div>
              <div className="lp-dark-feature-top">
                <span className="lp-eyebrow-mono">Soroban Smart Account</span>
                <span className="mono" style={{ fontSize: 11, color: "#ff8547" }}>
                  02 / POLICY
                </span>
              </div>
              <div className="lp-dark-feature-bottom">
                <div>
                  <h3>
                    Policy
                    <br />
                    Passport
                  </h3>
                  <Link href="/policy" className="lp-chip-btn on-dark">
                    <span className="lp-chip-icon orange">
                      <IconShield size={13} />
                    </span>
                    <span>View Policy</span>
                  </Link>
                </div>
                <p>
                  Reusable on-chain guardrails shared across Arbiter and delegated bots:
                  exposure caps, slippage limits, peg-drift circuit breakers, approved
                  venues, and human-in-the-loop thresholds enforced before funds move.
                </p>
              </div>
            </article>
          </div>
        </div>
      </section>

      {/* Fiery Orange Interactive Showcase Stage */}
      <section id="settlement" className="lp-section">
        <div className="lp-container">
          <div className="lp-section-head-center">
            <h2 className="lp-h2">
              Control Plane &amp;
              <br />
              Settlement Awareness
            </h2>
            <p
              style={{
                fontSize: 13.5,
                color: "var(--ink-soft)",
                margin: "14px auto 0",
                maxWidth: 460,
                lineHeight: 1.55,
              }}
            >
              Track every cross-chain intent, solver auction, parity check, and
              policy validation inside a single deterministic clearing workspace.
            </p>
          </div>
          <ControlPlaneStage />
        </div>
      </section>

      {/* Asymmetric Bento Grid */}
      <section id="guardrails" className="lp-section" style={{ paddingTop: 24 }}>
        <div className="lp-container">
          <div className="lp-section-head-split">
            <h2 className="lp-h2">
              Autonomous rails that
              <br />
              <span className="muted-tone">simplify and harden</span>
              <br />
              cross-chain clearing
            </h2>
            <p className="lp-lead">
              Built directly around Protocol 30 constraints — explicit TTL extension,
              per-intent persistent keys, and strict decimal normalization.
            </p>
          </div>

          <div className="lp-bento-row-1">
            {/* Charcoal Node Diagram Card */}
            <article className="lp-bento-card charcoal">
              <span className="lp-eyebrow-mono">Async Saga Engine</span>
              <h3 className="lp-bento-title">
                Escrow, route, and settle across chains with automatic timeout refunds
              </h3>
              <div
                style={{
                  marginTop: 38,
                  padding: "22px 20px",
                  borderRadius: 14,
                  background: "rgba(0,0,0,0.28)",
                  border: "1px solid rgba(255,255,255,0.07)",
                  display: "grid",
                  gridTemplateColumns: "1fr auto 1fr auto 1fr",
                  alignItems: "center",
                  gap: 10,
                }}
              >
                <div
                  style={{
                    border: "1px solid rgba(255,255,255,0.12)",
                    borderRadius: 10,
                    padding: "12px 10px",
                    textAlign: "center",
                    fontSize: 11,
                  }}
                  className="mono"
                >
                  <div style={{ color: "rgba(255,255,255,0.45)", fontSize: 9.5, marginBottom: 4 }}>
                    SOROBAN
                  </div>
                  INTENT_CREATED
                </div>
                <span style={{ color: "rgba(255,255,255,0.35)" }}>→</span>
                <div
                  style={{
                    borderRadius: 12,
                    padding: "14px 12px",
                    textAlign: "center",
                    background: "linear-gradient(145deg, #ff782e, #df420b)",
                    boxShadow: "0 12px 30px rgba(242,84,27,0.42)",
                    color: "#fff",
                    fontSize: 11,
                    fontWeight: 600,
                  }}
                  className="mono"
                >
                  <div style={{ fontSize: 9.5, opacity: 0.85, marginBottom: 4 }}>
                    ARBITER
                  </div>
                  DISPATCHED
                </div>
                <span style={{ color: "rgba(255,255,255,0.35)" }}>→</span>
                <div
                  style={{
                    border: "1px solid rgba(74,222,128,0.35)",
                    background: "rgba(34,197,94,0.08)",
                    borderRadius: 10,
                    padding: "12px 10px",
                    textAlign: "center",
                    fontSize: 11,
                    color: "#86efac",
                  }}
                  className="mono"
                >
                  <div style={{ color: "rgba(134,239,172,0.7)", fontSize: 9.5, marginBottom: 4 }}>
                    FILL PROOF
                  </div>
                  SETTLED
                </div>
              </div>
              <p
                style={{
                  marginTop: 22,
                  marginBottom: 0,
                  fontSize: 12,
                  lineHeight: 1.55,
                  color: "rgba(244,244,241,0.58)",
                  maxWidth: 380,
                }}
              >
                If no cryptographic FillProof arrives before the escrow deadline, the
                contract transitions LEG_DISPATCHED → TIMED_OUT → REFUNDED cleanly.
              </p>
            </article>

            {/* Light Policy Code Inspector Card */}
            <article className="lp-bento-card paper">
              <span className="lp-eyebrow-mono" style={{ color: "var(--ink-muted)" }}>
                Preflight Validation
              </span>
              <h3 className="lp-bento-title">
                Verify provenance, slippage, and peg drift before signing
              </h3>
              <pre
                className="mono"
                style={{
                  marginTop: 28,
                  marginBottom: 0,
                  padding: "16px 18px",
                  borderRadius: 12,
                  background: "#f8f7f4",
                  border: "1px solid rgba(17,17,16,0.09)",
                  fontSize: 11.2,
                  lineHeight: 1.65,
                  color: "#22211e",
                  overflowX: "auto",
                }}
              >
{`POST /v1/policy/check
{
  "assetId": "bAAPL",
  "provenance": "CANONICAL",
  "amountIn7d": "5000000000",
  "maxSlippageBps": 50,
  "pegDriftBps": 11
}
// → allowed: true · hitl: false`}
              </pre>
            </article>
          </div>

          {/* Full-width Black Reconciliation Feed */}
          <article className="lp-bento-card black lp-bento-full">
            <div className="lp-bento-split">
              <div>
                <span className="lp-eyebrow-mono">Off-Chain Indexer</span>
                <h3 className="lp-bento-title" style={{ fontSize: 25, maxWidth: 380 }}>
                  Continuous dual-chain reconciliation eliminates UI state drift
                </h3>
                <p
                  style={{
                    marginTop: 14,
                    marginBottom: 20,
                    fontSize: 12.5,
                    lineHeight: 1.6,
                    color: "rgba(244,244,241,0.58)",
                    maxWidth: 340,
                  }}
                >
                  Background watchers poll Soroban events, Base Sepolia receipts, Circle
                  Iris attestations, and relayer proofs to keep the clearing ledger truthful.
                </p>
                <Link href="/ledger" className="lp-chip-btn on-dark">
                  <span className="lp-chip-icon orange">
                    <IconArrowRight size={13} />
                  </span>
                  <span>Inspect Ledger</span>
                </Link>
              </div>

              <div
                style={{
                  borderRadius: 14,
                  background: "#111113",
                  border: "1px solid rgba(255,255,255,0.08)",
                  overflow: "hidden",
                }}
              >
                {LEDGER_PREVIEW.map((row, idx) => (
                  <div
                    key={row.id}
                    style={{
                      display: "grid",
                      gridTemplateColumns: "1.1fr 0.7fr 1.2fr 0.8fr auto",
                      gap: 12,
                      padding: "13px 16px",
                      alignItems: "center",
                      fontSize: 12,
                      borderBottom:
                        idx < LEDGER_PREVIEW.length - 1
                          ? "1px solid rgba(255,255,255,0.055)"
                          : "none",
                    }}
                  >
                    <span className="mono" style={{ color: "#f4f4f5" }}>
                      {row.id}
                    </span>
                    <span style={{ color: "#d4d4d8", fontWeight: 500 }}>{row.asset}</span>
                    <span className="mono" style={{ color: "#71717a", fontSize: 11 }}>
                      {row.rail}
                    </span>
                    <span className="mono" style={{ color: "#f4f4f5", textAlign: "right" }}>
                      {row.amount}
                    </span>
                    <span className={`pill ${row.cls}`} style={{ minWidth: 92, justifyContent: "center" }}>
                      <span className="pill-dot" />
                      {row.status}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </article>

          {/* Full-width Warm Taupe / Stone Guardrails Card */}
          <article className="lp-bento-card taupe">
            <svg
              viewBox="0 0 1200 320"
              fill="none"
              style={{
                position: "absolute",
                inset: 0,
                width: "100%",
                height: "100%",
                pointerEvents: "none",
                opacity: 0.25,
              }}
              aria-hidden="true"
            >
              <circle cx="940" cy="40" r="240" stroke="#ffffff" strokeWidth="1" />
              <circle cx="940" cy="40" r="360" stroke="#ffffff" strokeWidth="0.7" />
              <line x1="0" y1="205" x2="1200" y2="205" stroke="#ffffff" strokeWidth="0.7" />
            </svg>
            <div style={{ position: "relative", zIndex: 2 }}>
              <span className="lp-eyebrow-mono" style={{ color: "rgba(255,255,255,0.72)" }}>
                Protocol 30 Foundation
              </span>
              <h3 className="lp-bento-title" style={{ color: "#fff", maxWidth: 420 }}>
                Engineered around every non-negotiable Soroban constraint
              </h3>
              <div className="lp-bento-4col">
                <div>
                  <h4>CAP-84 W-Addresses</h4>
                  <p>
                    Virtual sub-balances live inside a shared treasury vault using muxed
                    contract strkey addresses parsed end-to-end.
                  </p>
                </div>
                <div>
                  <h4>Explicit TTL Management</h4>
                  <p>
                    Instance and persistent entries proactively call extend_ttl within the
                    120–180 day Protocol 30 ledger window.
                  </p>
                </div>
                <div>
                  <h4>7d ↔ 6/18d Normalization</h4>
                  <p>
                    Strict boundary conversion between Stellar SAC 7-decimal units and EVM
                    tokens with explicit dust accounting.
                  </p>
                </div>
                <div>
                  <h4>Dual-Side Parity</h4>
                  <p>
                    Symmetric caps, pause flags, and allowlists across Rust/Wasm escrow
                    and Solidity destination routers.
                  </p>
                </div>
              </div>
            </div>
          </article>
        </div>
      </section>

      {/* Ecosystem & Rails Matrix */}
      <section id="ecosystem" className="lp-section">
        <div className="lp-container">
          <div className="lp-section-head-split" style={{ marginBottom: 24 }}>
            <h2 className="lp-h2">
              Settle from Stellar
              <br />
              <span className="muted-tone">into native liquidity</span>
            </h2>
            <p className="lp-lead">
              Composable settlement rails, attestation APIs, and tokenized equity venues —
              without minting synthetic wrapped IOUs.
            </p>
          </div>

          {ECO_ROWS.map((group) => (
            <div key={group.title} className="lp-eco-group">
              <h3 className="lp-eco-label">{group.title}</h3>
              <p className="lp-eco-sub">{group.sub}</p>
              <div className="lp-eco-grid">
                {group.items.map((item) => (
                  <div key={item.name} className="lp-eco-tile">
                    <span
                      className="mono"
                      style={{
                        fontSize: 10,
                        padding: "3px 6px",
                        borderRadius: 4,
                        background: "#111110",
                        color: "#f8f7f4",
                        letterSpacing: "0.06em",
                      }}
                    >
                      {item.code}
                    </span>
                    <span>{item.name}</span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Split Proof Cards */}
      <section className="lp-section compact" style={{ paddingTop: 0 }}>
        <div className="lp-container">
          <div className="lp-section-head-center">
            <h2 className="lp-h2">
              Built for teams who
              <br />
              <span className="muted-tone">refuse silent drift.</span>
            </h2>
          </div>
          <div className="lp-proof-grid">
            <article className="lp-proof-card dark">
              <div className="lp-dark-feature-bg" style={{ opacity: 0.65 }}>
                <AsciiHalftoneField variant="dark" density={13} seed={19} />
              </div>
              <div style={{ position: "relative", zIndex: 2 }}>
                <span className="lp-eyebrow-mono">Escrow Guarantee</span>
              </div>
              <div style={{ position: "relative", zIndex: 2 }}>
                <div className="lp-proof-stat">100%</div>
                <p
                  style={{
                    fontSize: 12.5,
                    color: "rgba(244,244,241,0.72)",
                    maxWidth: 300,
                    margin: "10px 0 18px",
                    lineHeight: 1.5,
                  }}
                >
                  Time-bounded escrows release capital back to the owner&apos;s Stellar
                  vault automatically if a fill proof misses its deadline.
                </p>
                <Link href="/ledger" className="lp-chip-btn light">
                  <span className="lp-chip-icon black">
                    <IconArrowRight size={13} />
                  </span>
                  <span>Inspect Ledger</span>
                </Link>
              </div>
            </article>

            <article className="lp-proof-card stone">
              <div style={{ position: "absolute", inset: 0, pointerEvents: "none", opacity: 0.72 }}>
                <AsciiHalftoneField variant="stone" density={13} seed={23} />
              </div>
              <div style={{ position: "relative", zIndex: 2 }}>
                <span className="lp-eyebrow-mono" style={{ color: "var(--ink-soft)" }}>
                  Stellar Mainnet Spec
                </span>
              </div>
              <div style={{ position: "relative", zIndex: 2 }}>
                <div className="lp-proof-stat">P30</div>
                <p
                  style={{
                    fontSize: 12.5,
                    color: "var(--ink-soft)",
                    maxWidth: 300,
                    margin: "10px 0 18px",
                    lineHeight: 1.5,
                  }}
                >
                  Native Protocol 30 compliance with CAP-84 muxed accounts, CAP-88
                  millisecond headers, and monitored Soroban TTL reserves.
                </p>
                <Link href="/solvers" className="lp-chip-btn light">
                  <span className="lp-chip-icon black">
                    <IconArrowRight size={13} />
                  </span>
                  <span>View Health</span>
                </Link>
              </div>
            </article>
          </div>
        </div>
      </section>

      {/* Monumental Black Footer with Signature Interactive ASCII Terrain Matrix */}
      <footer className="lp-footer">
        <div className="lp-footer-wordmark">ARBITER</div>

        <div className="lp-footer-cols">
          <div style={{ color: "#f4f4f1" }}>
            <ArbiterMark size={28} />
            <p
              style={{
                fontSize: 12,
                color: "rgba(255,255,255,0.48)",
                maxWidth: 260,
                lineHeight: 1.55,
                marginTop: 14,
              }}
            >
              Agentic cross-chain RWA clearinghouse powered by Stellar Soroban,
              Circle CCTP, and Axelar GMP.
            </p>
          </div>
          <div className="lp-footer-col">
            <h4>Workspace</h4>
            <Link href="/terminal">Trade Terminal</Link>
            <Link href="/treasury">Treasury &amp; Yield</Link>
            <Link href="/policy">Policy Passport</Link>
            <Link href="/ledger">Clearing Ledger</Link>
          </div>
          <div className="lp-footer-col">
            <h4>Network</h4>
            <Link href="/solvers">Solvers &amp; Health</Link>
            <Link href="/passport">Agent Playground</Link>
            <a href="#architecture">Architecture</a>
            <a href="#ecosystem">Ecosystem Rails</a>
          </div>
          <div className="lp-footer-col">
            <h4>Protocol</h4>
            <span className="mono" style={{ display: "block", fontSize: 11.5, color: "rgba(255,255,255,0.58)", marginBottom: 8 }}>
              Protocol 30 · CAP-84 / CAP-88
            </span>
            <span className="mono" style={{ display: "block", fontSize: 11.5, color: "rgba(255,255,255,0.58)", marginBottom: 8 }}>
              CCTP Domain 27 · Base Sepolia
            </span>
            <span className="mono" style={{ display: "block", fontSize: 11.5, color: "rgba(255,255,255,0.42)" }}>
              Demo Testnet Mode
            </span>
          </div>
        </div>

        <div className="lp-footer-ascii-wrap">
          <AsciiFooterMatrix />
        </div>
        <div className="lp-footer-meta">
          <span>ARBITER // STELLAR SOROBAN CLEARINGHOUSE</span>
          <span>INTERACTIVE ASCII DEPTH FIELD</span>
        </div>
      </footer>
    </div>
  );
}
