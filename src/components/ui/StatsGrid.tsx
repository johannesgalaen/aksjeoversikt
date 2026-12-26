import React from "react";

export interface StatRow {
  label: string;
  value: React.ReactNode;
  tone?: "default" | "positive" | "negative" | "warning" | "muted";
  hint?: string;
}

export interface StatSection {
  title: string;
  rows: StatRow[];
}

export interface StatsColumn {
  sections: StatSection[];
}

export interface StatsGridProps {
  /** Up to 3 columns of stat sections, rendered flat without card-in-card nesting */
  columns: StatsColumn[];
  className?: string;
}

const TONE_CLASS: Record<NonNullable<StatRow["tone"]>, string> = {
  default: "text-primary",
  positive: "text-accent-text",
  negative: "text-negative",
  warning: "text-warning",
  muted: "text-secondary",
};

/**
 * 3-column high-density key-value statistics grid à la fiscal.ai "Company Statistics".
 * Left-aligned muted label (#9CA3AF), right-aligned tabular-nums value (#F3F4F6),
 * hairline 1px dividers (#22252B), compact 24px row height, zero card-in-card nesting.
 */
export function StatsGrid({ columns, className = "" }: StatsGridProps) {
  const gridColsClass =
    columns.length === 1
      ? "grid-cols-1"
      : columns.length === 2
        ? "grid-cols-1 md:grid-cols-2"
        : "grid-cols-1 md:grid-cols-3";

  return (
    <div className={`grid ${gridColsClass} gap-x-4 gap-y-4 ${className}`}>
      {columns.map((col, colIdx) => (
        <div key={colIdx} className="space-y-3.5 min-w-0">
          {col.sections.map((section) => (
            <div key={section.title} className="min-w-0">
              <h3 className="text-[11.5px] font-semibold text-primary pb-1 border-b border-hairline">
                {section.title}
              </h3>
              <dl className="divide-y divide-divider">
                {section.rows.map((row) => (
                  <div
                    key={row.label}
                    title={row.hint}
                    className="flex items-center justify-between gap-1.5 min-h-[23px] py-0.5 text-[12px] leading-tight"
                  >
                    <dt className="text-secondary truncate">{row.label}</dt>
                    <dd
                      className={`font-medium tabular-nums-lining whitespace-nowrap text-right ${
                        TONE_CLASS[row.tone ?? "default"]
                      }`}
                    >
                      {row.value}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
