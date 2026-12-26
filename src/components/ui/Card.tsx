import React from "react";

export interface CardProps {
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  bodyClassName?: string;
  noPadding?: boolean;
}

/**
 * Flat hairline-bordered panel matching fiscal.ai (#1B1D22 dark / #FFFFFF light).
 * Never nest Card inside Card — use hairline dividers (`border-divider`) instead.
 */
export function Card({
  title,
  subtitle,
  action,
  children,
  className = "",
  bodyClassName = "",
  noPadding = false,
}: CardProps) {
  const hasHeader = Boolean(title || subtitle || action);
  return (
    <section
      className={[
        "bg-surface border border-hairline rounded-[8px] flex flex-col",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {hasHeader && (
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-divider">
          <div className="min-w-0">
            {title && (
              <h2 className="text-[14.5px] font-semibold tracking-[-0.01em] text-primary leading-snug truncate">
                {title}
              </h2>
            )}
            {subtitle && (
              <p className="text-[12px] text-secondary mt-0.5 truncate">{subtitle}</p>
            )}
          </div>
          {action && <div className="shrink-0 flex items-center gap-2">{action}</div>}
        </div>
      )}
      <div className={[noPadding ? "" : "p-4", bodyClassName].filter(Boolean).join(" ")}>
        {children}
      </div>
    </section>
  );
}
