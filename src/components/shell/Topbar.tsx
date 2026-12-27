"use client";

import React from "react";
import { usePathname } from "next/navigation";
import { Eye, EyeOff, Moon, Plus, Search, Sun } from "lucide-react";
import { useTheme } from "@/contexts/ThemeContext";
import { usePrivacy } from "@/contexts/PrivacyContext";
import { useAppState } from "@/contexts/AppStateContext";

const ROUTE_TITLES: Record<string, { title: string; subtitle?: string }> = {
  "/": { title: "Oversikt", subtitle: "Portefølje & nøkkeltall" },
  "/companies": { title: "Selskaper", subtitle: "Portefølje & Watchlist" },
  "/valuation": { title: "Valuation", subtitle: "Rangert mulighetsunivers" },
  "/dividends": { title: "Utbytte", subtitle: "Utbytteoversikt, kalender & snøball" },
  "/calendar": { title: "Kvartalskalender", subtitle: "Kommende & nylige rapporter" },
  "/news": { title: "Nyheter & Briefs", subtitle: "Børsmeldinger, RSS & AI-oppsummeringer" },
  "/theses": { title: "Teser & Dagbok", subtitle: "Investeringsteser & beslutningslogg" },
  "/accounts": { title: "Kontoer & Handel", subtitle: "Beholdning, BSU/høyrente & transaksjoner" },
};

/**
 * Fixed 52px topbar matching fiscal.ai's crisp header bar.
 */
export function Topbar() {
  const pathname = usePathname();
  const { theme, toggleTheme, mounted } = useTheme();
  const { isPrivacyMode, togglePrivacyMode } = usePrivacy();
  const { openCommandPalette, openAddCompany, isDemo, topbarContent } = useAppState();

  const routeMeta = ROUTE_TITLES[pathname] ?? {
    title: pathname.startsWith("/companies/")
      ? decodeURIComponent(pathname.replace("/companies/", "").split("/")[0] ?? "Selskap")
      : "Aksjeoversikt",
  };

  return (
    <header className="h-[52px] shrink-0 bg-rail border-b border-hairline px-4 flex items-center justify-between gap-3 z-10">
      {/* Left: contextual page/company header slot */}
      <div className="min-w-0 flex items-center gap-3">
        {topbarContent ? (
          topbarContent
        ) : (
          <div className="flex items-baseline gap-2.5 min-w-0">
            <h1 className="text-[16px] font-semibold tracking-[-0.015em] text-primary truncate">
              {routeMeta.title}
            </h1>
            {routeMeta.subtitle && (
              <span className="hidden xl:inline text-[12px] text-muted truncate">
                {routeMeta.subtitle}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Right: global search, Demo indicator, Privacy (P), Theme, + Legg til selskap */}
      <div className="flex items-center gap-2 shrink-0">
        {/* Global search trigger (/ and Cmd+K) */}
        <button
          type="button"
          onClick={openCommandPalette}
          aria-label="Søk i portefølje, selskaper og teser"
          className="h-8 w-[190px] md:w-[250px] lg:w-[300px] px-2.5 rounded-[6px] bg-control border border-hairline hover:border-muted flex items-center justify-between gap-2 text-left transition-colors cursor-pointer"
        >
          <span className="flex items-center gap-2 min-w-0">
            <Search className="h-3.5 w-3.5 text-muted shrink-0" strokeWidth={1.7} />
            <span className="text-[12.5px] text-secondary truncate">
              Søk selskaper, teser, nyheter...
            </span>
          </span>
          <span className="hidden sm:inline-flex items-center gap-1 shrink-0">
            <kbd className="kbd-chip">/</kbd>
            <kbd className="kbd-chip">⌘K</kbd>
          </span>
        </button>

        {/* Discreet Demo indicator when using demo-data/ */}
        {isDemo && (
          <span
            title="Viser eksempelportefølje fra demo-data/. Kjør npm run init-portfolio for egne data."
            data-testid="demo-indicator"
            className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-[6px] bg-control border border-hairline text-[11.5px] font-medium text-secondary select-none"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-warning" />
            <span>Demo</span>
          </span>
        )}

        {/* Privacy mode toggle (P) */}
        <button
          type="button"
          onClick={togglePrivacyMode}
          aria-pressed={isPrivacyMode}
          aria-label={isPrivacyMode ? "Slå av personvernmodus (P)" : "Slå på personvernmodus (P)"}
          title={isPrivacyMode ? "Personvernmodus PÅ — trykk P for å vise beløp" : "Personvernmodus AV — trykk P for å skjule beløp"}
          data-testid="privacy-toggle"
          className={[
            "h-8 px-2 rounded-[6px] border inline-flex items-center gap-1.5 transition-colors cursor-pointer",
            isPrivacyMode
              ? "bg-accent-soft border-accent/40 text-accent-text"
              : "bg-control border-hairline text-secondary hover:text-primary hover:bg-control-active",
          ].join(" ")}
        >
          {isPrivacyMode ? (
            <EyeOff className="h-3.5 w-3.5" strokeWidth={1.7} />
          ) : (
            <Eye className="h-3.5 w-3.5" strokeWidth={1.7} />
          )}
          <kbd className="font-mono text-[10.5px] leading-none opacity-80">P</kbd>
        </button>

        {/* Dark / Light theme toggle */}
        <button
          type="button"
          onClick={toggleTheme}
          aria-label={theme === "dark" ? "Bytt til lyst tema" : "Bytt til mørkt tema"}
          title={theme === "dark" ? "Bytt til lyst tema" : "Bytt til mørkt tema"}
          data-testid="theme-toggle"
          className="h-8 w-8 rounded-[6px] bg-control border border-hairline text-secondary hover:text-primary hover:bg-control-active inline-flex items-center justify-center transition-colors cursor-pointer"
        >
          {mounted && theme === "light" ? (
            <Moon className="h-3.5 w-3.5" strokeWidth={1.7} />
          ) : (
            <Sun className="h-3.5 w-3.5" strokeWidth={1.7} />
          )}
        </button>

        {/* Single emerald primary CTA button */}
        <button
          type="button"
          onClick={openAddCompany}
          data-testid="add-company-trigger"
          className="h-8 px-3 rounded-[6px] bg-accent hover:bg-accent-hover text-white text-[12.5px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
        >
          <Plus className="h-3.5 w-3.5" strokeWidth={2.2} />
          <span>Legg til selskap</span>
        </button>
      </div>
    </header>
  );
}
