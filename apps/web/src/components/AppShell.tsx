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
  IconTerminal,
  IconVault,
  IconX,
} from "@/components/Icons";
import { useWallet } from "@/components/WalletContext";

interface NavItem {
  href: string;
  label: string;
  icon: (props: { size?: number }) => ReactNode;
}

const NAV_GROUPS: Array<{ id: string; title: string; items: NavItem[] }> = [
  {
    id: "main",
    title: "Workspace",
    items: [
      { href: "/terminal", label: "Terminal", icon: IconGrid },
      { href: "/treasury", label: "Treasury and yield", icon: IconVault },
      { href: "/policy", label: "Policy passport", icon: IconShield },
      { href: "/ledger", label: "Clearing ledger", icon: IconLedger },
    ],
  },
  {
    id: "features",
    title: "Operations",
    items: [
      { href: "/solvers", label: "Solvers and health", icon: IconPulse },
      { href: "/passport", label: "Agent playground", icon: IconTerminal },
    ],
  },
  {
    id: "tools",
    title: "Site",
    items: [{ href: "/", label: "Landing page", icon: IconCompass }],
  },
];

const PAGE_TITLES: Record<string, string> = {
  "/terminal": "Trade terminal",
  "/treasury": "Treasury and yield",
  "/policy": "Policy passport",
  "/ledger": "Clearing ledger",
  "/solvers": "Solvers and health",
  "/passport": "Agent playground",
};

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const wallet = useWallet();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({
    main: true,
    features: true,
    tools: true,
  });

  // Let the editorial landing page occupy the full viewport with its own navigation & footer.
  if (pathname === "/") {
    return <>{children}</>;
  }

  const pageTitle = PAGE_TITLES[pathname] ?? "Arbiter terminal";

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
            <ArbiterMark size={20} />
            {!collapsed && <span>Arbiter</span>}
          </Link>
          {!collapsed && (
            <button
              type="button"
              className="t-icon-btn"
              aria-label="Collapse sidebar"
              onClick={() => {
                if (mobileOpen) {
                  setMobileOpen(false);
                } else {
                  setCollapsed(true);
                }
              }}
            >
              {mobileOpen ? <IconX size={16} /> : <IconSidebarToggle size={16} />}
            </button>
          )}
        </div>

        {collapsed && (
          <button
            type="button"
            className="t-icon-btn"
            style={{ alignSelf: "center" }}
            aria-label="Expand sidebar"
            onClick={() => setCollapsed(false)}
          >
            <IconSidebarToggle size={16} />
          </button>
        )}

        <nav className="t-nav">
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
                      size={16}
                      className="t-nav-chevron"
                      style={{
                        transform: isOpen ? "rotate(0deg)" : "rotate(-90deg)",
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

        {!collapsed && (
          <footer className="t-sidebar-footer" aria-label="Protocol status">
            <div className="t-sidebar-status-row">
              <span className="t-sidebar-status-label">
                <span className="t-status-dot ok" />
                <span>Testnet P30</span>
              </span>
              <Link href="/solvers" className="t-sidebar-footer-link">
                TTL health
              </Link>
            </div>
            <div className="t-sidebar-status-row mono">
              <span>CAP-84 · CCTP D27</span>
            </div>
          </footer>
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
            <span className="t-topbar-status">
              <span className={`t-status-dot ${wallet.apiOnline ? "ok" : "warn"}`} />
              <span>{wallet.apiOnline ? "API live" : "API offline"}</span>
            </span>
          </div>

          <div className="t-topbar-right">
            <span className="t-topbar-route mono">
              Stellar Testnet → Base Sepolia
            </span>
            <Link
              href="/solvers"
              className="t-icon-btn t-topbar-bell"
              aria-label="Solvers and TTL health"
              title="Solvers and TTL health"
            >
              <IconBell size={16} />
            </Link>
            {wallet.address ? (
              <div className="t-wallet-connected">
                <StrKeyBadge address={wallet.address} />
                {wallet.apiOnline && !wallet.accessToken && (
                  <button
                    type="button"
                    className="btn sm"
                    disabled={wallet.connecting}
                    onClick={() => void wallet.authenticate()}
                  >
                    {wallet.connecting ? "Signing…" : "Sign in"}
                  </button>
                )}
                <button
                  type="button"
                  className="btn ghost sm"
                  title="Disconnect Freighter wallet"
                  aria-label="Disconnect Freighter wallet"
                  onClick={wallet.disconnect}
                >
                  Disconnect
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="btn sm"
                disabled={wallet.connecting}
                onClick={() => void wallet.connect()}
                title={wallet.error ?? "Connect Freighter Testnet wallet"}
              >
                {wallet.connecting ? "Connecting" : "Connect Freighter"}
              </button>
            )}
          </div>
        </header>

        {wallet.error && (
          <div className="t-wallet-error" role="alert">
            {wallet.error}
          </div>
        )}

        <main className="t-content">{children}</main>
      </div>
    </div>
  );
}
