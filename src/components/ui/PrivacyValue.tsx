"use client";

import React from "react";
import { usePrivacy } from "@/contexts/PrivacyContext";

export interface PrivacyValueProps {
  /** Formatted string or ReactNode representing a monetary amount or share quantity */
  children: React.ReactNode;
  /** Set to true if this value is a percentage/ratio that should NEVER be masked */
  alwaysVisible?: boolean;
  /** Custom mask placeholder (defaults to "•••") */
  mask?: string;
  className?: string;
}

/**
 * Masks monetary amounts and share quantities with "•••" when Privacy Mode (P) is active,
 * while always preserving percentages and ratios when `alwaysVisible` is true.
 */
export function PrivacyValue({
  children,
  alwaysVisible = false,
  mask = "•••",
  className = "",
}: PrivacyValueProps) {
  const { isPrivacyMode } = usePrivacy();

  if (isPrivacyMode && !alwaysVisible) {
    return (
      <span
        className={`tabular-nums-lining tracking-wider text-muted select-none ${className}`}
        aria-label="Skjult i personvernmodus"
        data-privacy-masked="true"
      >
        {mask}
      </span>
    );
  }

  return <span className={`tabular-nums-lining ${className}`}>{children}</span>;
}

export function formatNOK(value: number, decimals = 0): string {
  if (!Number.isFinite(value)) return "–";
  const formatted = new Intl.NumberFormat("nb-NO", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value);
  return `${formatted} kr`;
}

export function formatCurrency(value: number, currency = "NOK", decimals = 2): string {
  if (!Number.isFinite(value)) return "–";
  const formatted = new Intl.NumberFormat("nb-NO", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value);
  if (currency === "NOK") return `${formatted} kr`;
  return `${formatted} ${currency}`;
}

export function formatNumber(value: number, decimals = 0): string {
  if (!Number.isFinite(value)) return "–";
  return new Intl.NumberFormat("nb-NO", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value);
}

export function formatPercent(value: number, decimals = 1, signed = false): string {
  if (!Number.isFinite(value)) return "–";
  const sign = signed && value > 0 ? "+" : "";
  const formatted = new Intl.NumberFormat("nb-NO", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value);
  return `${sign}${formatted}%`;
}
