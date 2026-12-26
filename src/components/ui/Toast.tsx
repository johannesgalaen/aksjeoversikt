"use client";

import React from "react";
import { CheckCircle2, AlertCircle, Info, AlertTriangle, X } from "lucide-react";
import { useToast, type ToastVariant } from "@/contexts/ToastContext";

const ICON_MAP: Record<ToastVariant, React.ReactNode> = {
  success: <CheckCircle2 className="h-4 w-4 text-accent-text shrink-0" strokeWidth={1.8} />,
  error: <AlertCircle className="h-4 w-4 text-negative shrink-0" strokeWidth={1.8} />,
  warning: <AlertTriangle className="h-4 w-4 text-warning shrink-0" strokeWidth={1.8} />,
  info: <Info className="h-4 w-4 text-secondary shrink-0" strokeWidth={1.8} />,
};

const BORDER_MAP: Record<ToastVariant, string> = {
  success: "border-accent/40",
  error: "border-negative/40",
  warning: "border-warning/40",
  info: "border-hairline",
};

export function ToastViewport() {
  const { toasts, dismissToast } = useToast();

  if (toasts.length === 0) return null;

  return (
    <div
      className="fixed bottom-4 right-4 z-[60] flex flex-col gap-2 w-[340px] max-w-[calc(100vw-2rem)] pointer-events-none"
      aria-live="polite"
    >
      {toasts.map((item) => (
        <div
          key={item.id}
          role="status"
          className={`pointer-events-auto bg-surface border ${BORDER_MAP[item.variant]} rounded-[8px] px-3.5 py-2.5 flex items-start gap-2.5 shadow-lg`}
        >
          <div className="mt-0.5">{ICON_MAP[item.variant]}</div>
          <div className="min-w-0 flex-1">
            <p className="text-[12.5px] font-medium text-primary leading-snug">{item.title}</p>
            {item.description && (
              <p className="text-[12px] text-secondary mt-0.5 leading-snug">{item.description}</p>
            )}
          </div>
          <button
            type="button"
            onClick={() => dismissToast(item.id)}
            aria-label="Lukk varsel"
            className="p-0.5 rounded text-muted hover:text-primary transition-colors cursor-pointer"
          >
            <X className="h-3.5 w-3.5" strokeWidth={1.7} />
          </button>
        </div>
      ))}
    </div>
  );
}
