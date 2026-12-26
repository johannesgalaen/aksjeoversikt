"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  BookOpen,
  Building2,
  EyeOff,
  Newspaper,
  Plus,
  Search,
  Sun,
  X,
} from "lucide-react";
import { useAppState } from "@/contexts/AppStateContext";
import { usePrivacy } from "@/contexts/PrivacyContext";
import { useTheme } from "@/contexts/ThemeContext";
import { NAV_ITEMS } from "./IconRail";

interface SearchResultItem {
  id: string;
  group: "Selskaper" | "Teser" | "Nyheter" | "Navigasjon" | "Handlinger";
  title: string;
  subtitle?: string;
  badge?: string;
  href?: string;
  action?: () => void;
}

interface ApiSearchPayload {
  companies?: Array<{ ticker: string; name: string; status?: string; sector?: string }>;
  theses?: Array<{ ticker: string; name?: string; snippet?: string }>;
  news?: Array<{ id?: string; title: string; ticker?: string; source?: string; url?: string }>;
  results?: Array<{
    type?: string;
    ticker?: string;
    title: string;
    subtitle?: string;
    href?: string;
  }>;
}

function CommandPaletteDialog({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const { openAddCompany } = useAppState();
  const { togglePrivacyMode, isPrivacyMode } = usePrivacy();
  const { toggleTheme, theme } = useTheme();

  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [remoteItems, setRemoteItems] = useState<SearchResultItem[]>([]);
  const [loading, setLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 10);
    return () => window.clearTimeout(timer);
  }, []);

  // Debounced live search against /api/search
  useEffect(() => {
    const trimmed = query.trim();
    const controller = new AbortController();

    const timer = window.setTimeout(async () => {
      setLoading(true);
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(trimmed)}`, {
          signal: controller.signal,
        });
        if (!res.ok) {
          setRemoteItems([]);
          return;
        }
        const payload = (await res.json()) as ApiSearchPayload;
        const parsed: SearchResultItem[] = [];

        if (Array.isArray(payload.companies)) {
          for (const c of payload.companies) {
            parsed.push({
              id: `company-${c.ticker}`,
              group: "Selskaper",
              title: `${c.ticker} — ${c.name}`,
              subtitle: c.sector,
              badge: c.status === "watchlist" ? "Watchlist" : "Portefølje",
              href: `/companies/${encodeURIComponent(c.ticker)}`,
            });
          }
        }
        if (Array.isArray(payload.theses)) {
          for (const t of payload.theses) {
            parsed.push({
              id: `thesis-${t.ticker}`,
              group: "Teser",
              title: `Tese: ${t.name ? `${t.name} (${t.ticker})` : t.ticker}`,
              subtitle: t.snippet,
              href: `/companies/${encodeURIComponent(t.ticker)}?tab=thesis`,
            });
          }
        }
        if (Array.isArray(payload.news)) {
          for (const n of payload.news.slice(0, 5)) {
            parsed.push({
              id: `news-${n.id ?? n.title}`,
              group: "Nyheter",
              title: n.title,
              subtitle: [n.ticker, n.source].filter(Boolean).join(" · "),
              href: "/news",
            });
          }
        }
        if (Array.isArray(payload.results) && parsed.length === 0) {
          for (const r of payload.results) {
            const grp =
              r.type === "thesis"
                ? "Teser"
                : r.type === "news"
                  ? "Nyheter"
                  : "Selskaper";
            parsed.push({
              id: `res-${r.type ?? "item"}-${r.ticker ?? r.title}`,
              group: grp,
              title: r.title,
              subtitle: r.subtitle,
              href: r.href ?? (r.ticker ? `/companies/${encodeURIComponent(r.ticker)}` : "/"),
            });
          }
        }

        setRemoteItems(parsed);
      } catch {
        setRemoteItems([]);
      } finally {
        setLoading(false);
      }
    }, trimmed ? 140 : 0);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  const allItems = useMemo(() => {
    const q = query.trim().toLowerCase();

    const navMatches: SearchResultItem[] = NAV_ITEMS.filter(
      (n) => !q || n.label.toLowerCase().includes(q) || n.href.toLowerCase().includes(q)
    ).map((n) => ({
      id: `nav-${n.href}`,
      group: "Navigasjon",
      title: n.label,
      subtitle: n.href,
      href: n.href,
    }));

    const allActions: SearchResultItem[] = [
      {
        id: "action-add-company",
        group: "Handlinger",
        title: "Legg til nytt selskap",
        subtitle: "Opprett selskap i Portefølje eller Watchlist",
        action: () => {
          onClose();
          openAddCompany();
        },
      },
      {
        id: "action-privacy",
        group: "Handlinger",
        title: isPrivacyMode ? "Slå av personvernmodus" : "Slå på personvernmodus",
        subtitle: "Snarvei: P (skjuler beløp og antall, beholder %)",
        action: () => {
          togglePrivacyMode();
          onClose();
        },
      },
      {
        id: "action-theme",
        group: "Handlinger",
        title: theme === "dark" ? "Bytt til lyst tema" : "Bytt til mørkt tema",
        subtitle: "Lagres lokalt i nettleseren",
        action: () => {
          toggleTheme();
          onClose();
        },
      },
    ];

    const actions = allActions.filter(
      (a) =>
        !q ||
        a.title.toLowerCase().includes(q) ||
        (a.subtitle?.toLowerCase().includes(q) ?? false)
    );

    return [...remoteItems, ...navMatches, ...actions];
  }, [
    query,
    remoteItems,
    isPrivacyMode,
    theme,
    onClose,
    openAddCompany,
    togglePrivacyMode,
    toggleTheme,
  ]);

  const clampedIndex = Math.min(selectedIndex, Math.max(0, allItems.length - 1));

  const executeItem = (item: SearchResultItem | undefined) => {
    if (!item) return;
    if (item.action) {
      item.action();
      return;
    }
    if (item.href) {
      onClose();
      router.push(item.href);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/65 px-4 pt-[12vh]"
      role="dialog"
      aria-modal="true"
      aria-label="Hurtigsøk"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-[560px] bg-surface border border-hairline rounded-[8px] overflow-hidden shadow-2xl">
        {/* Search input bar */}
        <div className="flex items-center gap-2.5 px-3.5 h-12 border-b border-divider">
          <Search className="h-4 w-4 text-muted shrink-0" strokeWidth={1.7} />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                onClose();
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                setSelectedIndex((i) => Math.min(i + 1, Math.max(0, allItems.length - 1)));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setSelectedIndex((i) => Math.max(i - 1, 0));
              } else if (e.key === "Enter") {
                e.preventDefault();
                executeItem(allItems[clampedIndex]);
              }
            }}
            placeholder="Søk etter ticker, selskap, tese, nyhet eller handling..."
            className="flex-1 bg-transparent text-[13.5px] text-primary placeholder:text-muted focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                setSelectedIndex(0);
              }}
              aria-label="Tøm søk"
              className="p-1 rounded text-muted hover:text-primary cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
          <kbd className="kbd-chip">Esc</kbd>
        </div>

        {/* Results */}
        <div className="max-h-[380px] overflow-y-auto py-1.5">
          {loading && allItems.length === 0 ? (
            <div className="px-4 py-6 text-center text-[12.5px] text-secondary">
              Søker...
            </div>
          ) : allItems.length === 0 ? (
            <div className="px-4 py-8 text-center text-[12.5px] text-secondary">
              Ingen treff for «{query}».
            </div>
          ) : (
            allItems.map((item, idx) => {
              const isSelected = idx === clampedIndex;
              const prevGroup = idx > 0 ? allItems[idx - 1].group : null;
              const showGroup = item.group !== prevGroup;

              const Icon =
                item.group === "Selskaper"
                  ? Building2
                  : item.group === "Teser"
                    ? BookOpen
                    : item.group === "Nyheter"
                      ? Newspaper
                      : item.id === "action-add-company"
                        ? Plus
                        : item.id === "action-privacy"
                          ? EyeOff
                          : item.id === "action-theme"
                            ? Sun
                            : ArrowRight;

              return (
                <React.Fragment key={item.id}>
                  {showGroup && (
                    <div className="px-3.5 pt-2 pb-1 text-[10.5px] font-semibold uppercase tracking-[0.04em] text-muted">
                      {item.group}
                    </div>
                  )}
                  <button
                    type="button"
                    onMouseEnter={() => setSelectedIndex(idx)}
                    onClick={() => executeItem(item)}
                    className={`w-full px-3.5 py-2 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
                      isSelected ? "bg-control-active text-primary" : "text-primary hover:bg-hover"
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Icon
                        className={`h-3.5 w-3.5 shrink-0 ${
                          isSelected ? "text-accent-text" : "text-secondary"
                        }`}
                        strokeWidth={1.7}
                      />
                      <div className="min-w-0">
                        <div className="text-[13px] font-medium truncate">{item.title}</div>
                        {item.subtitle && (
                          <div className="text-[11.5px] text-secondary truncate">{item.subtitle}</div>
                        )}
                      </div>
                    </div>
                    {item.badge && (
                      <span className="text-[11px] px-1.5 py-0.5 rounded-[4px] bg-control border border-hairline text-secondary shrink-0">
                        {item.badge}
                      </span>
                    )}
                  </button>
                </React.Fragment>
              );
            })
          )}
        </div>

        {/* Footer keyboard hints */}
        <div className="px-3.5 py-2 border-t border-divider bg-rail flex items-center justify-between text-[11px] text-muted">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <kbd className="kbd-chip">↑</kbd>
              <kbd className="kbd-chip">↓</kbd>
              <span>velg</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="kbd-chip">↵</kbd>
              <span>åpne</span>
            </span>
          </div>
          <span className="font-mono">/ · ⌘K</span>
        </div>
      </div>
    </div>
  );
}

export function CommandPalette() {
  const { isCommandPaletteOpen, closeCommandPalette } = useAppState();
  if (!isCommandPaletteOpen) return null;
  return <CommandPaletteDialog onClose={closeCommandPalette} />;
}
