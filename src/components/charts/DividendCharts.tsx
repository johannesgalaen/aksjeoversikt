"use client";

import React, { useMemo } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useTheme } from "@/contexts/ThemeContext";
import { usePrivacy } from "@/contexts/PrivacyContext";
import { formatNOK, formatPercent } from "@/components/ui/PrivacyValue";
import { getChartThemeColors } from "./chartUtils";

export interface MonthlyDividendDatum {
  /** Month label e.g. "Jan", "Feb", "2026-01" or "Jan 26" */
  month: string;
  /** Received ordinary dividend in NOK (solid emerald) */
  receivedNok: number;
  /** Expected / upcoming ordinary dividend in NOK (muted emerald with 1px outline) */
  expectedNok: number;
  /** Optional extraordinary / special dividend in NOK */
  extraordinaryNok?: number;
  /** Optional BSU & high-yield savings interest bonus in NOK (matte amber) */
  interestNok?: number;
}

export interface MonthlyDividendChartProps {
  data: MonthlyDividendDatum[];
  height?: number;
  /** Mask NOK values when Privacy Mode is ON (defaults to true) */
  maskValues?: boolean;
  className?: string;
}

function formatCompactNok(value: number, masked: boolean): string {
  if (masked) return "•••";
  if (Math.abs(value) >= 1_000_000) {
    return `${new Intl.NumberFormat("nb-NO", { maximumFractionDigits: 1 }).format(value / 1_000_000)} mill`;
  }
  if (Math.abs(value) >= 10_000) {
    return `${new Intl.NumberFormat("nb-NO", { maximumFractionDigits: 0 }).format(value / 1_000)}k`;
  }
  return new Intl.NumberFormat("nb-NO", { maximumFractionDigits: 0 }).format(value);
}

/**
 * Stacked monthly dividend bar chart:
 * - Received: solid emerald (#1EB974 dark / #15995E light)
 * - Expected: muted emerald fill (34%) with crisp 1px emerald border
 * - Extraordinary (optional): restrained amber (#D99B26 / #B7791F)
 */
export function MonthlyDividendChart({
  data,
  height = 240,
  maskValues = true,
  className = "",
}: MonthlyDividendChartProps) {
  const { theme } = useTheme();
  const { isPrivacyMode } = usePrivacy();
  const colors = useMemo(() => getChartThemeColors(theme), [theme]);
  const masked = maskValues && isPrivacyMode;

  const hasExtraordinary = useMemo(
    () => data.some((d) => (d.extraordinaryNok ?? 0) > 0),
    [data]
  );

  const hasInterest = useMemo(
    () => data.some((d) => (d.interestNok ?? 0) > 0),
    [data]
  );

  const expectedFill =
    theme === "light" ? "rgba(21, 153, 94, 0.24)" : "rgba(30, 185, 116, 0.28)";
  const extraordinaryFill = hasInterest
    ? theme === "light"
      ? "#8F6532"
      : "#B87D3B"
    : colors.warning;
  const interestFill = colors.warning; // #D99B26 dark / #B7791F light

  if (data.length === 0) {
    return (
      <div
        style={{ height }}
        className={`flex items-center justify-center text-[12.5px] text-secondary ${className}`}
      >
        Ingen månedlige utbyttedata tilgjengelig.
      </div>
    );
  }

  return (
    <div className={`w-full flex flex-col gap-2 ${className}`}>
      {/* Compact legend */}
      <div className="flex flex-wrap items-center gap-4 text-[11.5px] text-secondary">
        <span className="inline-flex items-center gap-1.5">
          <span
            className="h-2.5 w-2.5 rounded-[2px] shrink-0"
            style={{ backgroundColor: colors.accent }}
          />
          <span>Mottatt</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span
            className="h-2.5 w-2.5 rounded-[2px] shrink-0"
            style={{
              backgroundColor: expectedFill,
              border: `1px solid ${colors.accent}`,
            }}
          />
          <span>Forventet</span>
        </span>
        {hasExtraordinary && (
          <span className="inline-flex items-center gap-1.5">
            <span
              className="h-2.5 w-2.5 rounded-[2px] shrink-0"
              style={{ backgroundColor: extraordinaryFill }}
            />
            <span>Ekstraordinært</span>
          </span>
        )}
        {hasInterest && (
          <span className="inline-flex items-center gap-1.5">
            <span
              className="h-2.5 w-2.5 rounded-[2px] shrink-0"
              style={{ backgroundColor: interestFill }}
            />
            <span>Renter (BSU/høyrente)</span>
          </span>
        )}
      </div>

      <div style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 8, right: 6, left: -8, bottom: 0 }}>
            <CartesianGrid vertical={false} stroke={colors.grid} />
            <XAxis
              dataKey="month"
              tick={{ fill: colors.text, fontSize: 11 }}
              axisLine={{ stroke: colors.border }}
              tickLine={false}
            />
            <YAxis
              orientation="right"
              tick={{ fill: colors.text, fontSize: 11 }}
              axisLine={false}
              tickLine={false}
              width={54}
              tickFormatter={(v: number) => formatCompactNok(v, masked)}
            />
            <Tooltip
              cursor={{ fill: theme === "dark" ? "rgba(255,255,255,0.04)" : "rgba(0,0,0,0.04)" }}
              content={({ active, payload }) => {
                if (!active || !payload || payload.length === 0) return null;
                const d = payload[0].payload as MonthlyDividendDatum;
                const total =
                  (d.receivedNok ?? 0) +
                  (d.expectedNok ?? 0) +
                  (d.extraordinaryNok ?? 0) +
                  (d.interestNok ?? 0);
                return (
                  <div className="bg-surface border border-hairline rounded-[6px] px-3 py-2 text-[12px] tabular-nums-lining shadow-md min-w-[185px]">
                    <div className="font-semibold text-primary mb-1">{d.month}</div>
                    {d.receivedNok > 0 && (
                      <div className="flex items-center justify-between gap-4 text-secondary">
                        <span>Mottatt</span>
                        <span className="font-medium text-accent-text">
                          {masked ? "•••" : formatNOK(d.receivedNok, 0)}
                        </span>
                      </div>
                    )}
                    {d.expectedNok > 0 && (
                      <div className="flex items-center justify-between gap-4 text-secondary">
                        <span>Forventet</span>
                        <span className="font-medium text-primary">
                          {masked ? "•••" : formatNOK(d.expectedNok, 0)}
                        </span>
                      </div>
                    )}
                    {(d.extraordinaryNok ?? 0) > 0 && (
                      <div className="flex items-center justify-between gap-4 text-secondary">
                        <span>Ekstraordinært</span>
                        <span className="font-medium text-warning">
                          {masked ? "•••" : formatNOK(d.extraordinaryNok ?? 0, 0)}
                        </span>
                      </div>
                    )}
                    {(d.interestNok ?? 0) > 0 && (
                      <div className="flex items-center justify-between gap-4 text-secondary">
                        <span>Renter (BSU/høyrente)</span>
                        <span className="font-medium text-warning">
                          {masked ? "•••" : formatNOK(d.interestNok ?? 0, 0)}
                        </span>
                      </div>
                    )}
                    <div className="flex items-center justify-between gap-4 text-primary font-semibold border-t border-divider mt-1 pt-1">
                      <span>Totalt</span>
                      <span>{masked ? "•••" : formatNOK(total, 0)}</span>
                    </div>
                  </div>
                );
              }}
            />
            <Bar
              dataKey="receivedNok"
              stackId="div"
              fill={colors.accent}
              radius={[2, 2, 0, 0]}
              maxBarSize={32}
              isAnimationActive={false}
            />
            <Bar
              dataKey="expectedNok"
              stackId="div"
              fill={expectedFill}
              stroke={colors.accent}
              strokeWidth={1}
              strokeDasharray="3 2"
              radius={[2, 2, 0, 0]}
              maxBarSize={32}
              isAnimationActive={false}
            />
            {hasExtraordinary && (
              <Bar
                dataKey="extraordinaryNok"
                stackId="div"
                fill={extraordinaryFill}
                radius={[2, 2, 0, 0]}
                maxBarSize={32}
                isAnimationActive={false}
              />
            )}
            {hasInterest && (
              <Bar
                dataKey="interestNok"
                stackId="div"
                fill={interestFill}
                radius={[2, 2, 0, 0]}
                maxBarSize={32}
                isAnimationActive={false}
              />
            )}
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

export interface DividendSnowballPoint {
  year: number;
  /** Optional display label e.g. "2027" or "År 1" */
  label?: string;
  /** Projected annual dividend without DRIP (NOK) */
  annualWithoutDripNok: number;
  /** Projected annual dividend with DRIP (NOK) */
  annualWithDripNok: number;
  /** Optional cumulative total dividend received up to this year (NOK) */
  cumulativeNok?: number;
}

export interface DividendSnowballChartProps {
  data: DividendSnowballPoint[];
  /** Highlight DRIP comparison when true (defaults to true) */
  dripEnabled?: boolean;
  height?: number;
  /** Mask NOK values when Privacy Mode is ON (defaults to true) */
  maskValues?: boolean;
  className?: string;
}

/**
 * 5–10 year "Utbyttesnøball" chart comparing projected annual dividends
 * without DRIP vs. with DRIP (reinvested dividends). Matte charcoal/emerald styling.
 */
export function DividendSnowballChart({
  data,
  dripEnabled = true,
  height = 240,
  maskValues = true,
  className = "",
}: DividendSnowballChartProps) {
  const { theme } = useTheme();
  const { isPrivacyMode } = usePrivacy();
  const colors = useMemo(() => getChartThemeColors(theme), [theme]);
  const masked = maskValues && isPrivacyMode;

  const chartData = useMemo(
    () =>
      data.map((pt) => ({
        ...pt,
        xLabel: pt.label ?? String(pt.year),
      })),
    [data]
  );

  const mutedBarColor = theme === "light" ? "#9CA3AF" : "#4B525E";

  if (chartData.length === 0) {
    return (
      <div
        style={{ height }}
        className={`flex items-center justify-center text-[12.5px] text-secondary ${className}`}
      >
        Ingen fremskrivningsdata for utbyttesnøball.
      </div>
    );
  }

  return (
    <div className={`w-full flex flex-col gap-2 ${className}`}>
      <div className="flex flex-wrap items-center gap-4 text-[11.5px] text-secondary">
        <span className="inline-flex items-center gap-1.5">
          <span
            className="h-2.5 w-2.5 rounded-[2px] shrink-0"
            style={{ backgroundColor: dripEnabled ? mutedBarColor : colors.accent }}
          />
          <span>Uten DRIP</span>
        </span>
        {dripEnabled && (
          <span className="inline-flex items-center gap-1.5">
            <span
              className="h-2.5 w-2.5 rounded-[2px] shrink-0"
              style={{ backgroundColor: colors.accent }}
            />
            <span>Med DRIP (reinvestert)</span>
          </span>
        )}
      </div>

      <div style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={chartData} margin={{ top: 8, right: 6, left: -8, bottom: 0 }}>
            <CartesianGrid vertical={false} stroke={colors.grid} />
            <XAxis
              dataKey="xLabel"
              tick={{ fill: colors.text, fontSize: 11 }}
              axisLine={{ stroke: colors.border }}
              tickLine={false}
            />
            <YAxis
              orientation="right"
              tick={{ fill: colors.text, fontSize: 11 }}
              axisLine={false}
              tickLine={false}
              width={54}
              tickFormatter={(v: number) => formatCompactNok(v, masked)}
            />
            <Tooltip
              cursor={{ fill: theme === "dark" ? "rgba(255,255,255,0.04)" : "rgba(0,0,0,0.04)" }}
              content={({ active, payload }) => {
                if (!active || !payload || payload.length === 0) return null;
                const pt = payload[0].payload as DividendSnowballPoint & { xLabel: string };
                const delta = pt.annualWithDripNok - pt.annualWithoutDripNok;
                const deltaPct =
                  pt.annualWithoutDripNok > 0
                    ? (delta / pt.annualWithoutDripNok) * 100
                    : 0;
                return (
                  <div className="bg-surface border border-hairline rounded-[6px] px-3 py-2 text-[12px] tabular-nums-lining shadow-md min-w-[195px]">
                    <div className="font-semibold text-primary mb-1">{pt.xLabel}</div>
                    <div className="flex items-center justify-between gap-4 text-secondary">
                      <span>Uten DRIP</span>
                      <span className="font-medium text-primary">
                        {masked ? "•••" : formatNOK(pt.annualWithoutDripNok, 0)}
                      </span>
                    </div>
                    {dripEnabled && (
                      <>
                        <div className="flex items-center justify-between gap-4 text-secondary mt-0.5">
                          <span>Med DRIP</span>
                          <span className="font-medium text-accent-text">
                            {masked ? "•••" : formatNOK(pt.annualWithDripNok, 0)}
                          </span>
                        </div>
                        {delta > 0 && (
                          <div className="flex items-center justify-between gap-4 text-secondary mt-0.5">
                            <span>DRIP-effekt</span>
                            <span className="font-medium text-accent-text">
                              {masked ? formatPercent(deltaPct, 1, true) : `+${formatNOK(delta, 0)} (${formatPercent(deltaPct, 1, true)})`}
                            </span>
                          </div>
                        )}
                      </>
                    )}
                    {typeof pt.cumulativeNok === "number" && Number.isFinite(pt.cumulativeNok) && (
                      <div className="flex items-center justify-between gap-4 text-secondary border-t border-divider mt-1 pt-1">
                        <span>Akkumulert</span>
                        <span className="font-medium text-primary">
                          {masked ? "•••" : formatNOK(pt.cumulativeNok, 0)}
                        </span>
                      </div>
                    )}
                  </div>
                );
              }}
            />
            <Bar
              dataKey="annualWithoutDripNok"
              fill={dripEnabled ? mutedBarColor : colors.accent}
              radius={[3, 3, 0, 0]}
              maxBarSize={26}
              isAnimationActive={false}
            />
            {dripEnabled && (
              <Bar
                dataKey="annualWithDripNok"
                fill={colors.accent}
                radius={[3, 3, 0, 0]}
                maxBarSize={26}
                isAnimationActive={false}
              />
            )}
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
