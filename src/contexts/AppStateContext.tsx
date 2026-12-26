"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";

export type DataSourceKind = "env" | "data" | "demo";

const SAVINGS_STORAGE_KEY = "aksjeoversikt-include-savings";
const SAVINGS_EVENT = "aksjeoversikt-savings-change";

export interface AppStateContextValue {
  // Command Palette (/ or Cmd+K)
  isCommandPaletteOpen: boolean;
  openCommandPalette: () => void;
  closeCommandPalette: () => void;
  toggleCommandPalette: () => void;

  // Add Company Modal (+ Legg til selskap)
  isAddCompanyOpen: boolean;
  openAddCompany: () => void;
  closeAddCompany: () => void;

  // Data source indicator (Demo badge in topbar)
  isDemo: boolean;
  dataSource: DataSourceKind;
  setDataSourceInfo: (info: { isDemo: boolean; source: DataSourceKind }) => void;

  // BSU & Høyrentekonto toggle (persisted across cockpit/accounts)
  includeSavings: boolean;
  setIncludeSavings: (include: boolean) => void;
  toggleIncludeSavings: () => void;

  // Contextual Topbar left slot (used by Company Room or custom page headers)
  topbarContent: React.ReactNode | null;
  setTopbarContent: (node: React.ReactNode | null) => void;

  // Mutation signal so pages can reactively refresh after adding a company
  dataVersion: number;
  bumpDataVersion: () => void;
}

const AppStateContext = createContext<AppStateContextValue | null>(null);

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (target.isContentEditable) return true;
  return Boolean(target.closest("[contenteditable='true']"));
}

function subscribeSavings(onStoreChange: () => void): () => void {
  const handleStorage = (e: StorageEvent) => {
    if (e.key === SAVINGS_STORAGE_KEY) onStoreChange();
  };
  window.addEventListener("storage", handleStorage);
  window.addEventListener(SAVINGS_EVENT, onStoreChange);
  return () => {
    window.removeEventListener("storage", handleStorage);
    window.removeEventListener(SAVINGS_EVENT, onStoreChange);
  };
}

function getSavingsSnapshot(): boolean {
  try {
    return window.localStorage.getItem(SAVINGS_STORAGE_KEY) !== "false";
  } catch {
    return true;
  }
}

function getSavingsServerSnapshot(): boolean {
  return true;
}

export function AppStateProvider({
  children,
  initialIsDemo = false,
  initialDataSource = "demo",
}: {
  children: React.ReactNode;
  initialIsDemo?: boolean;
  initialDataSource?: DataSourceKind;
}) {
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);
  const [isAddCompanyOpen, setIsAddCompanyOpen] = useState(false);
  const [isDemo, setIsDemo] = useState(initialIsDemo);
  const [dataSource, setDataSource] = useState<DataSourceKind>(initialDataSource);
  const includeSavings = useSyncExternalStore(
    subscribeSavings,
    getSavingsSnapshot,
    getSavingsServerSnapshot
  );
  const [topbarContent, setTopbarContent] = useState<React.ReactNode | null>(null);
  const [dataVersion, setDataVersion] = useState(0);

  const openCommandPalette = useCallback(() => setIsCommandPaletteOpen(true), []);
  const closeCommandPalette = useCallback(() => setIsCommandPaletteOpen(false), []);
  const toggleCommandPalette = useCallback(() => setIsCommandPaletteOpen((v) => !v), []);

  const openAddCompany = useCallback(() => setIsAddCompanyOpen(true), []);
  const closeAddCompany = useCallback(() => setIsAddCompanyOpen(false), []);

  const setDataSourceInfo = useCallback((info: { isDemo: boolean; source: DataSourceKind }) => {
    setIsDemo(info.isDemo);
    setDataSource(info.source);
  }, []);

  const setIncludeSavings = useCallback((include: boolean) => {
    try {
      window.localStorage.setItem(SAVINGS_STORAGE_KEY, String(include));
    } catch {
      // Ignore storage errors
    }
    window.dispatchEvent(new Event(SAVINGS_EVENT));
  }, []);

  const toggleIncludeSavings = useCallback(() => {
    setIncludeSavings(!getSavingsSnapshot());
  }, [setIncludeSavings]);

  const bumpDataVersion = useCallback(() => {
    setDataVersion((v) => v + 1);
  }, []);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      // Cmd+K or Ctrl+K works anywhere
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setIsCommandPaletteOpen((prev) => !prev);
        return;
      }

      // "/" opens command palette when not typing in an input
      if (!e.metaKey && !e.ctrlKey && !e.altKey && e.key === "/") {
        if (isEditableElement(e.target)) return;
        e.preventDefault();
        setIsCommandPaletteOpen(true);
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  return (
    <AppStateContext.Provider
      value={{
        isCommandPaletteOpen,
        openCommandPalette,
        closeCommandPalette,
        toggleCommandPalette,
        isAddCompanyOpen,
        openAddCompany,
        closeAddCompany,
        isDemo,
        dataSource,
        setDataSourceInfo,
        includeSavings,
        setIncludeSavings,
        toggleIncludeSavings,
        topbarContent,
        setTopbarContent,
        dataVersion,
        bumpDataVersion,
      }}
    >
      {children}
    </AppStateContext.Provider>
  );
}

export function useAppState(): AppStateContextValue {
  const ctx = useContext(AppStateContext);
  if (!ctx) {
    throw new Error("useAppState must be used within an AppStateProvider");
  }
  return ctx;
}
