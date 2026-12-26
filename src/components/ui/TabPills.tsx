"use client";

import React from "react";
import Link from "next/link";

export interface TabPillItem {
  id: string;
  label: string;
  href?: string;
  count?: number;
  icon?: React.ReactNode;
}

export interface TabPillsProps {
  items: TabPillItem[];
  activeId: string;
  onChange?: (id: string) => void;
  size?: "sm" | "md";
  className?: string;
}

/**
 * Matte 6px pill tabs matching fiscal.ai's horizontal tab bar
 * (#23262C inactive, #2E323A active in dark mode).
 */
export function TabPills({
  items,
  activeId,
  onChange,
  size = "md",
  className = "",
}: TabPillsProps) {
  const sizeClass =
    size === "sm"
      ? "h-7 px-2.5 text-[12px]"
      : "h-[34px] px-3.5 text-[13px]";

  return (
    <div
      role="tablist"
      className={[
        "flex items-center gap-1.5 overflow-x-auto no-scrollbar",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {items.map((item) => {
        const isActive = item.id === activeId;
        const baseClasses = [
          "inline-flex items-center justify-center gap-1.5 rounded-[6px] font-medium whitespace-nowrap transition-colors duration-150 select-none shrink-0",
          sizeClass,
          isActive
            ? "bg-control-active text-primary border border-hairline"
            : "bg-control text-secondary hover:text-primary hover:bg-control-active/70 border border-transparent",
        ].join(" ");

        const content = (
          <>
            {item.icon}
            <span>{item.label}</span>
            {typeof item.count === "number" && (
              <span
                className={`text-[11px] tabular-nums-lining px-1.5 py-0.2 rounded-[4px] ${
                  isActive ? "bg-surface text-primary" : "bg-surface/60 text-muted"
                }`}
              >
                {item.count}
              </span>
            )}
          </>
        );

        if (item.href) {
          return (
            <Link
              key={item.id}
              href={item.href}
              role="tab"
              aria-selected={isActive}
              className={baseClasses}
            >
              {content}
            </Link>
          );
        }

        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => onChange?.(item.id)}
            className={`${baseClasses} cursor-pointer`}
          >
            {content}
          </button>
        );
      })}
    </div>
  );
}
