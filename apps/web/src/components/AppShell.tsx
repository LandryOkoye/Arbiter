"use client";

import { StrKeyBadge } from "@arbiter/ui";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import {
  ArbiterMark,
  IconBell,
  IconChevronDown,
  IconCompass,
  IconGrid,
  IconLedger,
  IconMenu,
  IconPulse,
  IconShield,
  IconSidebarToggle,
  IconSpark,
  IconVault,
  IconX,
} from "@/components/Icons";
import { DEMO_OWNER_G } from "@/lib/demo-data";

interface NavItem {
  href: string;
  label: string;
  icon: (props: { size?: number }) => ReactNode;
}

const NAV_GROUPS: Array<{ id: string; title: string; items: NavItem[] }> = [
  {
    id: "main",
    title: "Main",
    items: [
      { href: "/terminal", label: "Terminal", icon: IconGrid },
      { href: "/treasury", label: "Treasury & Yield", icon: IconVault },
      { href: "/policy", label: "Policy Passport", icon: IconShield },
      { href: "/ledger", label: "Clearing Ledger", icon: IconLedger },
    ],
  },
  {
    id: "features",
    title: "Features",
    items: [
      { href: "/solvers", label: "Solvers & Health", icon: IconPulse },
      { href: "/passport", label: "Agent Playground", icon: IconSpark },
    ],
  },
  {
    id: "tools",
    title: "Overview",
    items: [{ href: "/", label: "Landing Page", icon: IconCompass }],
  },
];

const PAGE_TITLES: Record<string, string> = {
  "/terminal": "Trade Terminal",
  "/treasury": "Treasury & Yield",
  "/policy": "Policy Passport",
  "/ledger": "Clearing Ledger",
  "/solvers": "Solvers & Health",
  "/passport": "Agent Playground",
};

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [connected, setConnected] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [promoOpen, setPromoOpen] = useState(true);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({
    main: true,
    features: true,
    tools: true,
  });

  // Let the editorial landing page occupy the full viewport with its own navigation & footer.
  if (pathname === "/") {
    return <>{children}</>;
  }

  const pageTitle = PAGE_TITLES[pathname] ?? "Arbiter Terminal";

  function toggleGroup(id: string) {
    setOpenGroups((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  return (
    <div className="terminal-root">
      <div
        className={`t-backdrop${mobileOpen ? " open" : ""}`}
        onClick={() => setMobileOpen(false)}
        aria-hidden="true"
      />

      <aside
        className={`t-sidebar${collapsed ? " collapsed" : ""}${mobileOpen ? " mobile-open" : ""}`}
        aria-label="Workspace navigation"
      >
        <div className="t-sidebar-top">
          <Link href="/" className="t-brand" onClick={() => setMobileOpen(false)}>
            <ArbiterMark size={22} />
            {!collapsed && <span>Arbiter</span>}
          </Link>
          <button
            type="button"
            className="t-icon-btn"
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            onClick={() => {
              if (mobileOpen) {
                setMobileOpen(false);
              } else {
                setCollapsed((prev) => !prev);
              }
            }}
          >
            {mobileOpen ? <IconX size={15} /> : <IconSidebarToggle size={15} />}
          </button>
        </div>

        <nav style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          {NAV_GROUPS.map((group) => {
            const isOpen = openGroups[group.id] ?? true;
            return (
              <div key={group.id} className="t-nav-group">
                {!collapsed && (
                  <button
                    type="button"
                    className="t-nav-group-btn"
                    onClick={() => toggleGroup(group.id)}
                    aria-expanded={isOpen}
                  >
                    <span>{group.title}</span>
                    <IconChevronDown
                      size={13}
                      style={{
                        transform: isOpen ? "rotate(0deg)" : "rotate(-90deg)",
                        transition: "transform 0.15s ease",
                      }}
                    />
                  </button>
                )}
                {(isOpen || collapsed) && (
                  <div className="t-nav-list">
                    {group.items.map((item) => {
                      const Icon = item.icon;
                      const active = pathname === item.href;
                      return (
                        <Link
                          key={item.href}
                          href={item.href}
                          className={`t-nav-link${active ? " active" : ""}`}
                          title={collapsed ? item.label : undefined}
                          onClick={() => setMobileOpen(false)}
                        >
                          <Icon size={16} />
                          {!collapsed && <span>{item.label}</span>}
                        </Link>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </nav>

        {!collapsed && promoOpen && (
          <div className="t-sidebar-promo">
            <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 8 }}>
              <span className="t-promo-badge">
                <IconSpark size={14} />
              </span>
              <button
                type="button"
                aria-label="Dismiss protocol notice"
                onClick={() => setPromoOpen(false)}
                style={{
                  background: "transparent",
                  border: "none",
                  color: "rgba(255,255,255,0.45)",
                  cursor: "pointer",
                  padding: 2,
                }}
              >
                <IconX size={13} />
              </button>
            </div>
            <div>
              <p className="t-promo-title">Protocol 30 Active</p>
              <p className="t-promo-desc">
                CAP-84 muxed W-accounts, CCTP Domain 27, and Axelar GMP fill proofs verified on testnet.
              </p>
            </div>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <Link href="/passport" className="btn primary sm" style={{ flex: 1 }}>
                Simulate Policy
              </Link>
              <Link
                href="/solvers"
                style={{ fontSize: 11, color: "rgba(255,255,255,0.65)", padding: "0 4px" }}
              >
                Health
              </Link>
            </div>
          </div>
        )}
      </aside>

      <div className="t-main">
        <header className="t-topbar">
          <div className="t-topbar-left">
            <button
              type="button"
              className="t-icon-btn t-mobile-menu-btn"
              aria-label="Open navigation menu"
              onClick={() => setMobileOpen(true)}
            >
              <IconMenu size={16} />
            </button>
            <h1 className="t-page-title">{pageTitle}</h1>
            <span className="pill ok t-topbar-parity">
              <span className="pill-dot" />
              Parity: IN SYNC
            </span>
          </div>

          <div className="t-topbar-right">
            <span
              className="pill mono t-topbar-route"
              style={{ fontSize: 10.5, color: "var(--text-secondary)" }}
            >
              Stellar Testnet → Base Sepolia
            </span>
            <Link
              href="/solvers"
              className="t-icon-btn t-topbar-bell"
              aria-label="Protocol health alerts"
              title="Solvers & TTL Health"
            >
              <IconBell size={15} />
            </Link>
            {connected ? (
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <StrKeyBadge address={DEMO_OWNER_G} />
                <button
                  type="button"
                  className="t-icon-btn"
                  title="Disconnect demo wallet"
                  aria-label="Disconnect demo wallet"
                  onClick={() => setConnected(false)}
                  style={{
                    background: "linear-gradient(135deg, #ff782b, #c2390b)",
                    color: "#fff",
                    borderColor: "rgba(255,140,80,0.45)",
                    fontSize: 11,
                    fontWeight: 700,
                  }}
                >
                  A
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="btn primary sm"
                onClick={() => setConnected(true)}
              >
                Connect
              </button>
            )}
          </div>
        </header>

        <main className="t-content">{children}</main>
      </div>
    </div>
  );
}
