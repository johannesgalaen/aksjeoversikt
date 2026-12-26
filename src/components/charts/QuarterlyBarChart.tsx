"use client";

import React, { useMemo } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useTheme } from "@/contexts/ThemeContext";
import { getChartThemeColors } from "./chartUtils";

export interface QuarterlyBarDatum {
  period: string;
  value: number | null;
  secondaryValue?: number | null;
  yoyPct?: number | null;
}

export interface QuarterlyBarChartProps {
  data: QuarterlyBarDatum[];
  label: string;
  unit?: string;
  height?: number;
  formatValue?: (val: number) => string;
  className?: string;
}

function defaultFormat(val: number, unit?: string): string {
  const abs = Math.abs(val);
  let numStr: string;
  if (abs >= 1_000_000_000) {
    numStr = `${new Intl.NumberFormat("nb-NO", { maximumFractionDigits: 1 }).format(val / 1_000_000_000)} mrd`;
  } else if (abs >= 1_000_000) {
    numStr = `${new Intl.NumberFormat("nb-NO", { maximumFractionDigits: 1 }).format(val / 1_000_000)} mill`;
  } else {
    numStr = new Intl.NumberFormat("nb-NO", { maximumFractionDigits: 2 }).format(val);
  }
  if (!unit) return numStr;
  return unit === "%" ? `${numStr}%` : `${numStr} ${unit}`;
}

export function QuarterlyBarChart({
  data,
  label,
  unit,
  height = 220,
  formatValue,
  className = "",
}: QuarterlyBarChartProps) {
  const { theme } = useTheme();
  const colors = useMemo(() => getChartThemeColors(theme), [theme]);

  const cleanData = useMemo(
    () => data.filter((d) => d.value !== null && Number.isFinite(d.value)),
    [data]
  );

  const formatter = (val: number) => (formatValue ? formatValue(val) : defaultFormat(val, unit));

  if (cleanData.length === 0) {
    return (
      <div
        style={{ height }}
        className={`flex items-center justify-center text-[12.5px] text-secondary ${className}`}
      >
        Ingen kvartalsdata for {label}.
      </div>
    );
  }

  const hasNegatives = cleanData.some((d) => (d.value ?? 0) < 0);

  return (
    <div className={`w-full ${className}`} style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={cleanData} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
          <CartesianGrid
            strokeDasharray="0"
            vertical={false}
            stroke={colors.grid}
          />
          <XAxis
            dataKey="period"
            tick={{ fill: colors.text, fontSize: 11 }}
            axisLine={{ stroke: colors.border }}
            tickLine={false}
          />
          <YAxis
            orientation="right"
            tick={{ fill: colors.text, fontSize: 11 }}
            axisLine={false}
            tickLine={false}
            width={58}
            tickFormatter={(v: number) =>
              unit === "%"
                ? `${v}%`
                : Math.abs(v) >= 1000
                  ? new Intl.NumberFormat("nb-NO", { notation: "compact", maximumFractionDigits: 1 }).format(v)
                  : new Intl.NumberFormat("nb-NO", { maximumFractionDigits: 1 }).format(v)
            }
          />
          {hasNegatives && <ReferenceLine y={0} stroke={colors.border} />}
          <Tooltip
            cursor={{ fill: theme === "dark" ? "rgba(255,255,255,0.04)" : "rgba(0,0,0,0.04)" }}
            content={({ active, payload }) => {
              if (!active || !payload || payload.length === 0) return null;
              const datum = payload[0].payload as QuarterlyBarDatum;
              if (datum.value === null) return null;
              return (
                <div className="bg-surface border border-hairline rounded-[6px] px-3 py-2 text-[12px] tabular-nums-lining shadow-md">
                  <div className="font-semibold text-primary mb-0.5">{datum.period}</div>
                  <div className="flex items-center justify-between gap-4 text-secondary">
                    <span>{label}</span>
                    <span className="font-medium text-primary">{formatter(datum.value)}</span>
                  </div>
                  {typeof datum.yoyPct === "number" && Number.isFinite(datum.yoyPct) && (
                    <div className="flex items-center justify-between gap-4 text-secondary mt-0.5">
                      <span>YoY</span>
                      <span
                        className={`font-medium ${
                          datum.yoyPct >= 0 ? "text-accent-text" : "text-negative"
                        }`}
                      >
                        {datum.yoyPct >= 0 ? "+" : ""}
                        {new Intl.NumberFormat("nb-NO", { maximumFractionDigits: 1 }).format(datum.yoyPct)}%
                      </span>
                    </div>
                  )}
                </div>
              );
            }}
          />
          <Bar dataKey="value" radius={[3, 3, 0, 0]} maxBarSize={36}>
            {cleanData.map((entry, idx) => (
              <Cell
                key={`${entry.period}-${idx}`}
                fill={(entry.value ?? 0) >= 0 ? colors.accent : colors.negative}
              />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
