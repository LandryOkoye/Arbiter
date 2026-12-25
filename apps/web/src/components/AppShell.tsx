"use client";

import { StrKeyBadge } from "@arbiter/ui";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import { DEMO_OWNER_G } from "@/lib/demo-data";

const NAV_ITEMS = [
  { href: "/terminal", label: "Terminal & Trade" },
  { href: "/treasury", label: "Treasury & Yield" },
  { href: "/policy", label: "Policy Passport" },
  { href: "/ledger", label: "Clearing Ledger" },
  { href: "/solvers", label: "Solvers & Health" },
  { href: "/passport", label: "Agent Playground" },
];

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [connected, setConnected] = useState(false);

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-dot" />
          <span>ARBITER</span>
        </div>
        <nav className="nav">
          {NAV_ITEMS.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className={`nav-link${pathname === item.href ? " active" : ""}`}
            >
              {item.label}
            </Link>
          ))}
        </nav>
        <div style={{ marginTop: "auto", padding: "0 6px" }} className="muted">
          Protocol 30 · CAP-84/88
          <br />
          CCTP Domain 27 · Axelar GMP
        </div>
      </aside>
      <div className="main">
        <header className="topbar">
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span className="pill ok">Parity: IN SYNC</span>
            <span className="pill">Stellar Testnet → Base Sepolia</span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            {connected ? (
              <StrKeyBadge address={DEMO_OWNER_G} />
            ) : (
              <button className="btn primary" onClick={() => setConnected(true)}>
                Connect Freighter (Demo)
              </button>
            )}
          </div>
        </header>
        <main className="content">{children}</main>
      </div>
    </div>
  );
}
