"use client";

import React, { useEffect } from "react";
import { X } from "lucide-react";

export type ModalSize = "sm" | "md" | "lg" | "xl";

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  size?: ModalSize;
  className?: string;
}

const SIZE_CLASSES: Record<ModalSize, string> = {
  sm: "max-w-[420px]",
  md: "max-w-[540px]",
  lg: "max-w-[700px]",
  xl: "max-w-[1080px]",
};

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  size = "md",
  className = "",
}: ModalProps) {
  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/65 px-4 pt-[8vh] pb-8 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={[
          "w-full bg-surface border border-hairline rounded-[8px] flex flex-col overflow-hidden",
          SIZE_CLASSES[size],
          className,
        ]
          .filter(Boolean)
          .join(" ")}
      >
        {(title || subtitle) && (
          <div className="flex items-start justify-between gap-4 px-5 py-3.5 border-b border-divider">
            <div className="min-w-0">
              {title && (
                <h2 className="text-[15px] font-semibold text-primary leading-snug">
                  {title}
                </h2>
              )}
              {subtitle && (
                <p className="text-[12px] text-secondary mt-0.5">{subtitle}</p>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Lukk"
              className="p-1 rounded-[5px] text-secondary hover:text-primary hover:bg-control transition-colors cursor-pointer shrink-0"
            >
              <X className="h-4 w-4" strokeWidth={1.7} />
            </button>
          </div>
        )}
        <div className="p-5 overflow-y-auto max-h-[72vh]">{children}</div>
        {footer && (
          <div className="px-5 py-3 border-t border-divider bg-rail flex items-center justify-end gap-2">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
