"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  Building2,
  Calculator,
  Coins,
  Calendar,
  Newspaper,
  BookOpen,
  Wallet,
  Command,
  type LucideIcon,
} from "lucide-react";
import { useAppState } from "@/contexts/AppStateContext";

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  matchPrefix?: string;
}

export const NAV_ITEMS: readonly NavItem[] = [
  { href: "/", label: "Oversikt", icon: LayoutDashboard },
  { href: "/companies", label: "Selskaper", icon: Building2, matchPrefix: "/companies" },
  { href: "/valuation", label: "Valuation", icon: Calculator, matchPrefix: "/valuation" },
  { href: "/dividends", label: "Utbytte", icon: Coins, matchPrefix: "/dividends" },
  { href: "/calendar", label: "Kalender", icon: Calendar, matchPrefix: "/calendar" },
  { href: "/news", label: "Nyheter", icon: Newspaper, matchPrefix: "/news" },
  { href: "/theses", label: "Teser", icon: BookOpen, matchPrefix: "/theses" },
  { href: "/accounts", label: "Kontoer", icon: Wallet, matchPrefix: "/accounts" },
] as const;

/**
 * Fixed 64px left icon-rail matching fiscal.ai's compact terminal navigation.
 */
export function IconRail() {
  const pathname = usePathname();
  const { openCommandPalette } = useAppState();

  const isActive = (item: NavItem): boolean => {
    if (item.href === "/") return pathname === "/";
    return pathname === item.href || pathname.startsWith(`${item.href}/`);
  };

  return (
    <aside
      aria-label="Hovednavigasjon"
      className="w-16 shrink-0 h-full bg-rail border-r border-hairline flex flex-col items-center justify-between py-2.5 select-none z-20"
    >
      {/* Top brand mark + navigation items */}
      <div className="flex flex-col items-center w-full gap-1">
        <Link
          href="/"
          title="Aksjeoversikt — Oversikt"
          className="flex flex-col items-center justify-center mb-2 group"
        >
          <div className="h-8 w-8 rounded-[6px] bg-control border border-hairline flex items-center justify-center group-hover:border-accent/60 transition-colors">
            <svg
              width="18"
              height="18"
              viewBox="0 0 18 18"
              fill="none"
              aria-hidden="true"
            >
              <rect x="2" y="10" width="3.2" height="6" rx="1" fill="var(--text-primary)" />
              <rect x="7.4" y="6" width="3.2" height="10" rx="1" fill="var(--text-primary)" />
              <rect x="12.8" y="2" width="3.2" height="14" rx="1" fill="var(--accent)" />
            </svg>
          </div>
          <span className="text-[9.5px] font-mono text-muted mt-1 leading-none">v1.5</span>
        </Link>

        <nav className="flex flex-col items-center gap-0.5 w-full px-0.5">
          {NAV_ITEMS.map((item) => {
            const active = isActive(item);
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={[
                  "relative w-full py-1.5 px-0.5 rounded-[6px] flex flex-col items-center justify-center gap-1 transition-colors duration-150",
                  active
                    ? "bg-control-active text-primary"
                    : "text-secondary hover:text-primary hover:bg-control/70",
                ].join(" ")}
              >
                {active && (
                  <span
                    className="absolute left-0 top-1.5 bottom-1.5 w-[2px] rounded-r bg-accent"
                    aria-hidden="true"
                  />
                )}
                <Icon size={18} strokeWidth={1.6} />
                <span className="text-[10px] leading-none font-medium tracking-[-0.02em] whitespace-nowrap">
                  {item.label}
                </span>
              </Link>
            );
          })}
        </nav>
      </div>

      {/* Bottom quick-search shortcut trigger */}
      <div className="flex flex-col items-center w-full px-1.5 pt-2 border-t border-divider">
        <button
          type="button"
          onClick={openCommandPalette}
          title="Hurtigsøk (/ eller ⌘K)"
          aria-label="Åpne hurtigsøk"
          className="w-full py-2 rounded-[6px] flex flex-col items-center justify-center gap-1 text-secondary hover:text-primary hover:bg-control/70 transition-colors cursor-pointer"
        >
          <Command size={16} strokeWidth={1.6} />
          <span className="text-[10px] font-mono leading-none text-muted">⌘K</span>
        </button>
      </div>
    </aside>
  );
}
