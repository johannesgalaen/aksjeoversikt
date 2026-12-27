"use client";

import React, { useMemo, useState } from "react";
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
  /** Optional full un-truncated label displayed in hover tooltip */
  fullLabel?: string;
  weightPct: number;
  valueNok?: number;
}

export interface AllocationBarChartProps {
  data: AllocationSlice[];
  height?: number;
  /** Optional maximum rows before rolling remaining entries into "Øvrige (N)" with expand toggle */
  maxItems?: number;
  className?: string;
}

interface CustomYAxisTickProps {
  x?: string | number;
  y?: string | number;
  payload?: { value?: string | number };
}

function truncateLabel(text: string, maxChars = 22): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars - 1).trimEnd()}…`;
}

/**
 * Horizontal exposure chart (Sektor / Valuta / Geografi / Konto / Selskap) built with Recharts.
 * Collision-free single-line SVG Y-axis ticks, dynamic height for 10–30+ rows, optional `maxItems`
 * roll-up, and full Privacy Mode support (masks NOK while always keeping %).
 */
export function AllocationBarChart({
  data,
  height,
  maxItems,
  className = "",
}: AllocationBarChartProps) {
  const { theme } = useTheme();
  const { isPrivacyMode } = usePrivacy();
  const [showAll, setShowAll] = useState(false);

  const sorted = useMemo(
    () => [...data].filter((d) => d.weightPct > 0).sort((a, b) => b.weightPct - a.weightPct),
    [data]
  );

  const canTruncate = typeof maxItems === "number" && maxItems > 0 && sorted.length > maxItems;

  const displayedRows = useMemo<AllocationSlice[]>(() => {
    if (!canTruncate || showAll || typeof maxItems !== "number") {
      return sorted;
    }
    const head = sorted.slice(0, maxItems);
    const tail = sorted.slice(maxItems);
    const tailWeight = tail.reduce((acc, item) => acc + item.weightPct, 0);
    const hasValueNok = tail.some((item) => typeof item.valueNok === "number");
    const tailValueNok = hasValueNok
      ? tail.reduce((acc, item) => acc + (item.valueNok ?? 0), 0)
      : undefined;

    return [
      ...head,
      {
        label: `Øvrige (${tail.length})`,
        fullLabel: `Øvrige (${tail.length} poster)`,
        weightPct: tailWeight,
        valueNok: tailValueNok,
      },
    ];
  }, [sorted, canTruncate, showAll, maxItems]);

  const rowHeight = 34;
  const computedHeight = Math.max(
    height ?? 0,
    Math.max(180, displayedRows.length * rowHeight + 24)
  );

  // Restrained neutral/emerald palette — zero electric blue
  const palette =
    theme === "light"
      ? ["#15995E", "#2E7D5B", "#4B5563", "#7A8291", "#B7791F", "#9CA3AF"]
      : ["#1EB974", "#2D9C6C", "#6B7280", "#8B93A1", "#D99B26", "#525866"];

  const tickFill = theme === "light" ? "#5A6270" : "#9CA3AF";

  const renderSingleLineTick = (props: CustomYAxisTickProps) => {
    const x = Number(props.x ?? 0);
    const y = Number(props.y ?? 0);
    const raw = String(props.payload?.value ?? "");
    const display = truncateLabel(raw, 22);
    return (
      <text
        x={x - 6}
        y={y}
        textAnchor="end"
        dominantBaseline="central"
        fill={tickFill}
        fontSize={12}
        fontFamily="Inter, ui-sans-serif, system-ui, -apple-system, sans-serif"
      >
        {display}
      </text>
    );
  };

  if (sorted.length === 0) {
    return (
      <div className={`py-8 text-center text-[12.5px] text-secondary ${className}`}>
        Ingen eksponeringsdata tilgjengelig.
      </div>
    );
  }

  return (
    <div className={`w-full flex flex-col gap-2 ${className}`}>
      <div className="w-full" style={{ height: computedHeight }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={displayedRows}
            layout="vertical"
            margin={{ top: 4, right: 56, left: 4, bottom: 4 }}
          >
            <XAxis type="number" hide domain={[0, "dataMax"]} />
            <YAxis
              type="category"
              dataKey="label"
              width={168}
              interval={0}
              axisLine={false}
              tickLine={false}
              tick={renderSingleLineTick}
            />
            <Tooltip
              cursor={{ fill: theme === "dark" ? "rgba(255,255,255,0.03)" : "rgba(0,0,0,0.03)" }}
              content={({ active, payload }) => {
                if (!active || !payload || payload.length === 0) return null;
                const item = payload[0].payload as AllocationSlice;
                return (
                  <div className="bg-surface border border-hairline rounded-[6px] px-3 py-2 text-[12px] tabular-nums-lining shadow-md max-w-[260px]">
                    <div className="font-semibold text-primary break-words">
                      {item.fullLabel ?? item.label}
                    </div>
                    <div className="text-secondary mt-0.5">
                      Andel:{" "}
                      <strong className="text-primary">{formatPercent(item.weightPct, 1)}</strong>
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
              {displayedRows.map((entry, idx) => (
                <Cell key={`${entry.label}-${idx}`} fill={palette[idx % palette.length]} />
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

      {canTruncate && typeof maxItems === "number" && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => setShowAll((prev) => !prev)}
            className="h-7 px-2.5 rounded-[5px] bg-control hover:bg-control-active border border-hairline text-[11.5px] font-medium text-secondary hover:text-primary transition-colors cursor-pointer tabular-nums-lining"
          >
            {showAll ? `Topp ${maxItems}` : `Vis alle (${sorted.length})`}
          </button>
        </div>
      )}
    </div>
  );
}
