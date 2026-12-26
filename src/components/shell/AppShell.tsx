"use client";

import React, { useEffect } from "react";
import { IconRail } from "./IconRail";
import { Topbar } from "./Topbar";
import { CommandPalette } from "./CommandPalette";
import { AddCompanyModal } from "./AddCompanyModal";
import { ToastViewport } from "@/components/ui/Toast";
import { useAppState } from "@/contexts/AppStateContext";

export interface AppShellProps {
  children: React.ReactNode;
}

/**
 * Reusable terminal shell combining the fixed 64px left icon-rail,
 * 52px contextual topbar, scrollable canvas, global search palette,
 * Add Company modal, and Toast viewport.
 */
export function AppShell({ children }: AppShellProps) {
  return (
    <div className="h-screen w-screen overflow-hidden flex bg-canvas text-primary">
      <IconRail />
      <div className="flex-1 min-w-0 h-full flex flex-col overflow-hidden">
        <Topbar />
        <main className="flex-1 overflow-y-auto overflow-x-hidden bg-canvas">
          {children}
        </main>
      </div>
      <CommandPalette />
      <AddCompanyModal />
      <ToastViewport />
    </div>
  );
}

/**
 * Declarative helper allowing any page (e.g. Company Room) to render
 * contextual content inside the 52px Topbar's left slot.
 */
export function TopbarSlot({ children }: { children: React.ReactNode }) {
  const { setTopbarContent } = useAppState();

  useEffect(() => {
    setTopbarContent(children);
    return () => setTopbarContent(null);
  }, [children, setTopbarContent]);

  return null;
}

/**
 * Standard high-density page container with consistent desktop spacing.
 */
export function PageContainer({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`max-w-[1640px] mx-auto px-5 py-4 space-y-4 ${className}`}>
      {children}
    </div>
  );
}
