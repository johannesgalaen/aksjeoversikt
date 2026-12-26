"use client";

import React, { useMemo } from "react";
import {
  Bar,
  BarChart,
  Cell,
  LabelList,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useTheme } from "@/contexts/ThemeContext";
import { usePrivacy } from "@/contexts/PrivacyContext";
import { formatNOK, formatPercent } from "@/components/ui/PrivacyValue";

export interface AllocationSlice {
  label: string;
  weightPct: number;
  valueNok?: number;
}

export interface AllocationBarChartProps {
  data: AllocationSlice[];
  height?: number;
  className?: string;
}

/**
 * Horizontal exposure chart (Sektor / Valuta / Geografi / Konto) built with Recharts.
 * Respects Privacy Mode (masks NOK amounts while always showing weights %).
 */
export function AllocationBarChart({
  data,
  height,
  className = "",
}: AllocationBarChartProps) {
  const { theme } = useTheme();
  const { isPrivacyMode } = usePrivacy();

  const sorted = useMemo(
    () => [...data].filter((d) => d.weightPct > 0).sort((a, b) => b.weightPct - a.weightPct),
    [data]
  );

  const computedHeight = height ?? Math.max(140, sorted.length * 30 + 16);

  // Restrained neutral/emerald palette — zero electric blue
  const palette =
    theme === "light"
      ? ["#15995E", "#2E7D5B", "#4B5563", "#7A8291", "#B7791F", "#9CA3AF"]
      : ["#1EB974", "#2D9C6C", "#6B7280", "#8B93A1", "#D99B26", "#525866"];

  if (sorted.length === 0) {
    return (
      <div className={`py-8 text-center text-[12.5px] text-secondary ${className}`}>
        Ingen eksponeringsdata tilgjengelig.
      </div>
    );
  }

  return (
    <div className={`w-full ${className}`} style={{ height: computedHeight }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={sorted}
          layout="vertical"
          margin={{ top: 2, right: 54, left: 4, bottom: 2 }}
        >
          <XAxis type="number" hide domain={[0, "dataMax"]} />
          <YAxis
            type="category"
            dataKey="label"
            width={92}
            axisLine={false}
            tickLine={false}
            tick={{
              fill: theme === "light" ? "#5A6270" : "#9CA3AF",
              fontSize: 12,
            }}
          />
          <Tooltip
            cursor={{ fill: theme === "dark" ? "rgba(255,255,255,0.03)" : "rgba(0,0,0,0.03)" }}
            content={({ active, payload }) => {
              if (!active || !payload || payload.length === 0) return null;
              const item = payload[0].payload as AllocationSlice;
              return (
                <div className="bg-surface border border-hairline rounded-[6px] px-3 py-2 text-[12px] tabular-nums-lining shadow-md">
                  <div className="font-semibold text-primary">{item.label}</div>
                  <div className="text-secondary mt-0.5">
                    Andel: <strong className="text-primary">{formatPercent(item.weightPct, 1)}</strong>
                  </div>
                  {typeof item.valueNok === "number" && (
                    <div className="text-secondary">
                      Verdi:{" "}
                      <strong className="text-primary">
                        {isPrivacyMode ? "•••" : formatNOK(item.valueNok, 0)}
                      </strong>
                    </div>
                  )}
                </div>
              );
            }}
          />
          <Bar dataKey="weightPct" radius={[0, 4, 4, 0]} barSize={14} isAnimationActive={false}>
            {sorted.map((entry, idx) => (
              <Cell key={entry.label} fill={palette[idx % palette.length]} />
            ))}
            <LabelList
              dataKey="weightPct"
              position="right"
              offset={6}
              formatter={(value: unknown) =>
                typeof value === "number" ? formatPercent(value, 1) : ""
              }
              style={{
                fill: theme === "light" ? "#111318" : "#F3F4F6",
                fontSize: 11.5,
                fontWeight: 500,
                fontVariantNumeric: "tabular-nums lining-nums",
              }}
            />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
