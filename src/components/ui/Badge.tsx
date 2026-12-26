import React from "react";

export type BadgeVariant = "neutral" | "positive" | "negative" | "warning" | "accent";

export interface BadgeProps {
  children: React.ReactNode;
  variant?: BadgeVariant;
  dot?: boolean;
  className?: string;
  title?: string;
}

const VARIANT_CLASSES: Record<BadgeVariant, string> = {
  neutral: "bg-control text-secondary border-hairline",
  positive: "bg-accent-soft text-accent-text border-accent/25",
  accent: "bg-accent text-white border-transparent",
  negative: "bg-negative-soft text-negative border-negative/25",
  warning: "bg-warning-soft text-warning border-warning/25",
};

const DOT_CLASSES: Record<BadgeVariant, string> = {
  neutral: "bg-muted",
  positive: "bg-accent",
  accent: "bg-white",
  negative: "bg-negative",
  warning: "bg-warning",
};

export function Badge({
  children,
  variant = "neutral",
  dot = false,
  className = "",
  title,
}: BadgeProps) {
  return (
    <span
      title={title}
      className={[
        "inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded-[5px] border text-[11px] leading-[1.2] font-medium whitespace-nowrap tabular-nums-lining",
        VARIANT_CLASSES[variant],
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {dot && (
        <span className={`inline-block h-1.5 w-1.5 rounded-full shrink-0 ${DOT_CLASSES[variant]}`} />
      )}
      {children}
    </span>
  );
}
