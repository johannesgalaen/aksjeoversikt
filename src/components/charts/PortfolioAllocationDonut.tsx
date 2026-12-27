"use client";

import React, { useMemo, useState } from "react";
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";
import { Check } from "lucide-react";
import { useTheme } from "@/contexts/ThemeContext";
import { usePrivacy } from "@/contexts/PrivacyContext";
import { PrivacyValue, formatNOK, formatPercent } from "@/components/ui/PrivacyValue";

export type DonutCategoryId = "stocks" | "indexFunds" | "bsu" | "highYield";

export interface PortfolioDonutItem {
  id: string;
  /** Primary display label, e.g. "GOOGL", "HESM", "Nordnet Global Indeks", "BSU DNB" */
  label: string;
  /** Optional secondary label, e.g. "Alphabet Inc." */
  sublabel?: string;
  category: DonutCategoryId;
  valueNok: number;
}

export interface PortfolioAllocationDonutProps {
  items: PortfolioDonutItem[];
  investmentCashNok?: number;
  className?: string;
}

interface CategoryMeta {
  id: DonutCategoryId;
  label: string;
  darkSwatch: string;
  lightSwatch: string;
}

const CATEGORIES: readonly CategoryMeta[] = [
  { id: "stocks", label: "Aksjer", darkSwatch: "#1EB974", lightSwatch: "#15995E" },
  { id: "indexFunds", label: "Indeksfond", darkSwatch: "#2D9C6C", lightSwatch: "#2E7D5B" },
  { id: "bsu", label: "BSU", darkSwatch: "#D99B26", lightSwatch: "#B7791F" },
  { id: "highYield", label: "Høyrentekonto", darkSwatch: "#6B7280", lightSwatch: "#5A6270" },
] as const;

/**
 * Curated 18-color matte fiscal.ai palette (emerald, jade, sage, deep teal, warm ochre/amber,
 * olive, bronze, warm pewter/charcoal — zero electric blue, zero neon).
 * Ordered so consecutive slices always have clear hue/luminance separation.
 */
const DARK_SLICE_PALETTE = [
  "#1EB974", // Emerald primary
  "#D99B26", // Warm amber
  "#38988A", // Deep jade-teal
  "#8C939E", // Cool pewter
  "#68A357", // Matte moss green
  "#C47D3B", // Muted copper
  "#2B7A63", // Forest pine
  "#B5A25C", // Warm khaki gold
  "#5B7D73", // Dusty sage
  "#A9665B", // Restrained terracotta
  "#22C57E", // Bright emerald
  "#78826B", // Olive gray
  "#C29248", // Soft ochre
  "#4E6E6B", // Slate spruce
  "#9B8778", // Warm taupe
  "#3FA67E", // Seafoam matte
  "#6A707C", // Charcoal stone
  "#8D9E68", // Lichen green
] as const;

const LIGHT_SLICE_PALETTE = [
  "#15995E", // Emerald primary
  "#B7791F", // Warm amber
  "#267A6E", // Deep jade-teal
  "#5A6270", // Cool pewter
  "#4D843E", // Matte moss green
  "#A46328", // Muted copper
  "#1F604D", // Forest pine
  "#8F7D3B", // Warm khaki gold
  "#45655B", // Dusty sage
  "#915046", // Restrained terracotta
  "#1A8254", // Deep emerald
  "#5F6853", // Olive gray
  "#9D7231", // Soft ochre
  "#3B5855", // Slate spruce
  "#7A685B", // Warm taupe
  "#2E8B67", // Seafoam matte
  "#787F8C", // Stone gray
  "#6C7D4C", // Lichen green
] as const;

const CATEGORY_LABEL_MAP: Record<DonutCategoryId, string> = {
  stocks: "Aksjer",
  indexFunds: "Indeksfond",
  bsu: "BSU",
  highYield: "Høyrentekonto",
};

interface ComputedDonutSlice extends PortfolioDonutItem {
  weightPct: number;
  color: string;
}

/**
 * Interactive per-position fiscal.ai Donut chart for `Oversikt`.
 * Shows EVERY individual position (stocks, index funds, BSU accounts, high-yield savings)
 * as its own slice sorted largest → smallest, controlled by 4 independent matte checkboxes.
 */
export function PortfolioAllocationDonut({
  items,
  investmentCashNok,
  className = "",
}: PortfolioAllocationDonutProps) {
  const { theme } = useTheme();
  const { isPrivacyMode } = usePrivacy();

  const [enabled, setEnabled] = useState<Record<DonutCategoryId, boolean>>({
    stocks: true,
    indexFunds: true,
    bsu: true,
    highYield: true,
  });
  const [activeId, setActiveId] = useState<string | null>(null);

  const toggleCategory = (id: DonutCategoryId) => {
    setEnabled((prev) => ({ ...prev, [id]: !prev[id] }));
    setActiveId(null);
  };

  const validItems = useMemo(
    () =>
      items.filter(
        (item) => typeof item.valueNok === "number" && Number.isFinite(item.valueNok) && item.valueNok > 0
      ),
    [items]
  );

  const countsByCategory = useMemo(() => {
    const counts: Record<DonutCategoryId, number> = {
      stocks: 0,
      indexFunds: 0,
      bsu: 0,
      highYield: 0,
    };
    for (const item of validItems) {
      counts[item.category] += 1;
    }
    return counts;
  }, [validItems]);

  const activeSlices = useMemo<ComputedDonutSlice[]>(() => {
    const filtered = validItems
      .filter((item) => enabled[item.category])
      .sort((a, b) => b.valueNok - a.valueNok);

    const total = filtered.reduce((sum, item) => sum + item.valueNok, 0);
    const palette = theme === "light" ? LIGHT_SLICE_PALETTE : DARK_SLICE_PALETTE;

    return filtered.map((item, idx) => ({
      ...item,
      weightPct: total > 0 ? (item.valueNok / total) * 100 : 0,
      color: palette[idx % palette.length],
    }));
  }, [validItems, enabled, theme]);

  const totalSelectedNok = useMemo(
    () => activeSlices.reduce((sum, slice) => sum + slice.valueNok, 0),
    [activeSlices]
  );

  const activeSlice = useMemo(
    () => (activeId ? activeSlices.find((s) => s.id === activeId) ?? null : null),
    [activeId, activeSlices]
  );

  const anyChecked = Object.values(enabled).some(Boolean);

  return (
    <div className={`w-full flex flex-col gap-3.5 ${className}`}>
      {/* 4 independent matte checkboxes with item counts */}
      <div
        className="flex flex-wrap items-center gap-2"
        role="group"
        aria-label="Velg aktivaklasser i fordelingsdiagram"
      >
        {CATEGORIES.map((cat) => {
          const isOn = enabled[cat.id];
          const count = countsByCategory[cat.id];
          const swatch = theme === "light" ? cat.lightSwatch : cat.darkSwatch;
          return (
            <button
              key={cat.id}
              type="button"
              role="checkbox"
              aria-checked={isOn}
              onClick={() => toggleCategory(cat.id)}
              className={[
                "h-7 px-2.5 rounded-[6px] border text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer select-none tabular-nums-lining",
                isOn
                  ? "bg-control-active border-hairline text-primary"
                  : "bg-control/50 border-transparent text-muted hover:text-secondary hover:bg-control",
              ].join(" ")}
            >
              <span
                className="h-3.5 w-3.5 rounded-[3px] inline-flex items-center justify-center shrink-0 border"
                style={{
                  backgroundColor: isOn ? swatch : "transparent",
                  borderColor: isOn ? swatch : "var(--border-hairline)",
                }}
                aria-hidden="true"
              >
                {isOn && <Check className="h-2.5 w-2.5 text-white" strokeWidth={3} />}
              </span>
              <span>{cat.label}</span>
              <span className="text-[11px] text-muted">({count})</span>
            </button>
          );
        })}
      </div>

      {/* Main split: Donut + scrollable per-position breakdown list */}
      <div className="grid grid-cols-1 md:grid-cols-12 items-center gap-4">
        {/* Donut chart */}
        <div className="md:col-span-5 relative h-[240px] w-full flex items-center justify-center">
          {activeSlices.length > 0 ? (
            <>
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={activeSlices}
                    dataKey="valueNok"
                    nameKey="label"
                    cx="50%"
                    cy="50%"
                    innerRadius="62%"
                    outerRadius="88%"
                    paddingAngle={activeSlices.length > 1 ? 1.5 : 0}
                    stroke="none"
                    isAnimationActive={false}
                    onMouseEnter={(_data, idx) => {
                      const target = activeSlices[idx];
                      if (target) setActiveId(target.id);
                    }}
                    onMouseLeave={() => setActiveId(null)}
                  >
                    {activeSlices.map((slice) => {
                      const isDimmed = activeId !== null && activeId !== slice.id;
                      return (
                        <Cell
                          key={slice.id}
                          fill={slice.color}
                          fillOpacity={isDimmed ? 0.45 : 1}
                          style={{ cursor: "pointer", transition: "fill-opacity 120ms ease" }}
                        />
                      );
                    })}
                  </Pie>
                  <Tooltip
                    content={({ active, payload }) => {
                      if (!active || !payload || payload.length === 0) return null;
                      const slice = payload[0].payload as ComputedDonutSlice;
                      return (
                        <div className="bg-surface border border-hairline rounded-[6px] px-3 py-2 text-[12px] tabular-nums-lining shadow-md max-w-[240px]">
                          <div className="flex items-center gap-1.5 font-semibold text-primary">
                            <span
                              className="h-2 w-2 rounded-full shrink-0"
                              style={{ backgroundColor: slice.color }}
                            />
                            <span className="truncate">{slice.label}</span>
                          </div>
                          {slice.sublabel && (
                            <div className="text-[11px] text-muted truncate mt-0.5">
                              {slice.sublabel} · {CATEGORY_LABEL_MAP[slice.category]}
                            </div>
                          )}
                          <div className="text-secondary mt-1">
                            Andel:{" "}
                            <strong className="text-primary">
                              {formatPercent(slice.weightPct, 1)}
                            </strong>
                          </div>
                          <div className="text-secondary">
                            Verdi:{" "}
                            <strong className="text-primary">
                              {isPrivacyMode ? "•••" : formatNOK(slice.valueNok, 0)}
                            </strong>
                          </div>
                        </div>
                      );
                    }}
                  />
                </PieChart>
              </ResponsiveContainer>

              {/* Centered dynamic readout (shows hovered position or total selected) */}
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center px-8">
                <span className="text-[11px] font-medium text-secondary leading-tight truncate max-w-[130px]">
                  {activeSlice ? activeSlice.label : "Total valgt"}
                </span>
                <span className="text-[15.5px] font-semibold text-primary tabular-nums-lining tracking-[-0.015em] mt-0.5">
                  <PrivacyValue>
                    {formatNOK(activeSlice ? activeSlice.valueNok : totalSelectedNok, 0)}
                  </PrivacyValue>
                </span>
                {activeSlice ? (
                  <span className="text-[11px] font-medium text-accent-text tabular-nums-lining mt-0.5">
                    {formatPercent(activeSlice.weightPct, 1)}
                  </span>
                ) : (
                  <span className="text-[10.5px] text-muted tabular-nums-lining mt-0.5">
                    {activeSlices.length} {activeSlices.length === 1 ? "post" : "poster"}
                  </span>
                )}
              </div>
            </>
          ) : (
            <div className="w-full h-full rounded-[6px] bg-canvas border border-hairline flex flex-col items-center justify-center text-center px-4">
              <p className="text-[12.5px] font-medium text-primary">
                {anyChecked ? "Ingen beholdning i valgte klasser" : "Ingen aktivaklasser valgt"}
              </p>
              <p className="text-[11.5px] text-secondary mt-1">
                {anyChecked
                  ? "Valgte aktivaklasser har 0 kr i verdi."
                  : "Huk av minst én aktivaklasse over for å vise fordelingen."}
              </p>
            </div>
          )}
        </div>

        {/* Scrollable right-aligned breakdown list of every position */}
        <div className="md:col-span-7 flex flex-col justify-center min-w-0">
          {activeSlices.length > 0 ? (
            <div className="max-h-[260px] overflow-y-auto pr-1 divide-y divide-divider border-t border-b border-divider">
              {activeSlices.map((slice) => {
                const isHighlighted = activeId === slice.id;
                return (
                  <div
                    key={slice.id}
                    onMouseEnter={() => setActiveId(slice.id)}
                    onMouseLeave={() => setActiveId(null)}
                    title={
                      slice.sublabel
                        ? `${slice.label} — ${slice.sublabel} (${CATEGORY_LABEL_MAP[slice.category]})`
                        : `${slice.label} (${CATEGORY_LABEL_MAP[slice.category]})`
                    }
                    className={`flex items-center justify-between gap-3 py-1.5 px-1.5 rounded-[4px] text-[12px] tabular-nums-lining transition-colors cursor-default ${
                      isHighlighted ? "bg-control-active/80 text-primary" : "text-primary hover:bg-hover/60"
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="h-2.5 w-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: slice.color }}
                      />
                      <span className="font-medium truncate">{slice.label}</span>
                      {slice.sublabel && (
                        <span className="hidden sm:inline text-[11px] text-muted truncate">
                          {slice.sublabel}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-3 shrink-0 text-right">
                      <span className="w-[46px] text-secondary font-medium">
                        {formatPercent(slice.weightPct, 1)}
                      </span>
                      <span className="min-w-[88px] font-medium text-primary">
                        <PrivacyValue>{formatNOK(slice.valueNok, 0)}</PrivacyValue>
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="py-6 text-center text-[12px] text-secondary border-t border-b border-divider">
              Ingen poster å vise.
            </div>
          )}

          {typeof investmentCashNok === "number" && investmentCashNok > 0 && (
            <div className="flex items-center justify-between gap-3 pt-2 px-1.5 text-[11.5px] text-secondary tabular-nums-lining">
              <span>Kontanter på investeringskontoer</span>
              <span className="font-medium text-primary">
                <PrivacyValue>{formatNOK(investmentCashNok, 0)}</PrivacyValue>
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
