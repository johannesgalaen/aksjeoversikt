"use client";

import React, { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";

export type SortDirection = "asc" | "desc";

export interface DataTableColumn<T> {
  key: string;
  header: string;
  align?: "left" | "right" | "center";
  sortable?: boolean;
  sortValue?: (row: T) => string | number | null | undefined;
  render: (row: T) => React.ReactNode;
  width?: string;
  className?: string;
  headerClassName?: string;
}

export interface DataTableProps<T> {
  data: T[];
  columns: DataTableColumn<T>[];
  rowKey: (row: T, index: number) => string;
  defaultSortKey?: string;
  defaultSortDirection?: SortDirection;
  onRowClick?: (row: T) => void;
  emptyMessage?: string;
  compact?: boolean;
  stickyHeader?: boolean;
  className?: string;
  rowClassName?: (row: T) => string;
}

export function DataTable<T>({
  data,
  columns,
  rowKey,
  defaultSortKey,
  defaultSortDirection = "desc",
  onRowClick,
  emptyMessage = "Ingen rader å vise.",
  compact = false,
  stickyHeader = false,
  className = "",
  rowClassName,
}: DataTableProps<T>) {
  const [sortKey, setSortKey] = useState<string | null>(defaultSortKey ?? null);
  const [sortDir, setSortDir] = useState<SortDirection>(defaultSortDirection);

  const handleSort = (col: DataTableColumn<T>) => {
    if (!col.sortable) return;
    if (sortKey === col.key) {
      setSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(col.key);
      setSortDir(col.align === "right" ? "desc" : "asc");
    }
  };

  const sortedData = useMemo(() => {
    if (!sortKey) return data;
    const col = columns.find((c) => c.key === sortKey);
    if (!col || !col.sortValue) return data;

    const getVal = col.sortValue;
    return [...data].sort((a, b) => {
      const av = getVal(a);
      const bv = getVal(b);

      if (av == null && bv == null) return 0;
      if (av == null) return 1;
      if (bv == null) return -1;

      let cmp = 0;
      if (typeof av === "number" && typeof bv === "number") {
        cmp = av - bv;
      } else {
        cmp = String(av).localeCompare(String(bv), "nb");
      }
      return sortDir === "asc" ? cmp : -cmp;
    });
  }, [data, columns, sortKey, sortDir]);

  const cellPadding = compact ? "px-2.5 py-1.5" : "px-3 py-2";
  const headPadding = compact ? "px-2.5 py-2" : "px-3 py-2.5";

  return (
    <div className={`w-full overflow-x-auto ${className}`}>
      <table className="w-full border-collapse text-[12.5px] tabular-nums-lining">
        <thead>
          <tr
            className={`border-b border-hairline text-secondary ${
              stickyHeader ? "sticky top-0 z-10 bg-surface" : ""
            }`}
          >
            {columns.map((col) => {
              const alignClass =
                col.align === "right"
                  ? "text-right"
                  : col.align === "center"
                    ? "text-center"
                    : "text-left";
              const isSorted = sortKey === col.key;

              return (
                <th
                  key={col.key}
                  style={col.width ? { width: col.width } : undefined}
                  className={[
                    headPadding,
                    alignClass,
                    "font-medium text-[11.5px] tracking-[0.01em] whitespace-nowrap select-none",
                    col.sortable ? "cursor-pointer hover:text-primary transition-colors" : "",
                    col.headerClassName ?? "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  onClick={() => handleSort(col)}
                >
                  <span
                    className={`inline-flex items-center gap-1 ${
                      col.align === "right"
                        ? "flex-row-reverse"
                        : col.align === "center"
                          ? "justify-center"
                          : ""
                    }`}
                  >
                    <span>{col.header}</span>
                    {col.sortable && (
                      <span className={isSorted ? "text-accent-text" : "text-muted/60"}>
                        {isSorted ? (
                          sortDir === "asc" ? (
                            <ArrowUp className="h-3 w-3" strokeWidth={1.8} />
                          ) : (
                            <ArrowDown className="h-3 w-3" strokeWidth={1.8} />
                          )
                        ) : (
                          <ArrowUpDown className="h-3 w-3" strokeWidth={1.5} />
                        )}
                      </span>
                    )}
                  </span>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody className="divide-y divide-divider">
          {sortedData.length === 0 ? (
            <tr>
              <td colSpan={columns.length} className="px-4 py-8 text-center text-secondary text-[13px]">
                {emptyMessage}
              </td>
            </tr>
          ) : (
            sortedData.map((row, idx) => (
              <tr
                key={rowKey(row, idx)}
                onClick={onRowClick ? () => onRowClick(row) : undefined}
                className={[
                  "transition-colors duration-100",
                  onRowClick ? "cursor-pointer hover:bg-hover" : "hover:bg-hover/50",
                  rowClassName ? rowClassName(row) : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
              >
                {columns.map((col) => {
                  const alignClass =
                    col.align === "right"
                      ? "text-right"
                      : col.align === "center"
                        ? "text-center"
                        : "text-left";
                  return (
                    <td
                      key={col.key}
                      className={`${cellPadding} ${alignClass} whitespace-nowrap text-primary ${
                        col.className ?? ""
                      }`}
                    >
                      {col.render(row)}
                    </td>
                  );
                })}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
