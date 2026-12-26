import React from "react";

export interface EmptyStateProps {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
  className?: string;
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  className = "",
}: EmptyStateProps) {
  return (
    <div
      className={[
        "flex flex-col items-center justify-center text-center py-10 px-6",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {icon && (
        <div className="mb-3 h-10 w-10 rounded-[8px] bg-control border border-hairline flex items-center justify-center text-secondary">
          {icon}
        </div>
      )}
      <h3 className="text-[14px] font-semibold text-primary">{title}</h3>
      {description && (
        <p className="text-[12.5px] text-secondary mt-1 max-w-md leading-relaxed">
          {description}
        </p>
      )}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
