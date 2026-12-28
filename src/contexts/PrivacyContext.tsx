"use client";

import React, { createContext, useCallback, useContext, useEffect, useSyncExternalStore } from "react";

const PRIVACY_STORAGE_KEY = "aksjeoversikt-privacy";
const PRIVACY_EVENT = "aksjeoversikt-privacy-change";

export interface PrivacyContextValue {
  isPrivacyMode: boolean;
  setPrivacyMode: (enabled: boolean) => void;
  togglePrivacyMode: () => void;
}

const PrivacyContext = createContext<PrivacyContextValue | null>(null);

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (target.isContentEditable) return true;
  return Boolean(target.closest("[contenteditable='true']"));
}

function subscribePrivacy(onStoreChange: () => void): () => void {
  const handleStorage = (e: StorageEvent) => {
    if (e.key === PRIVACY_STORAGE_KEY) onStoreChange();
  };
  window.addEventListener("storage", handleStorage);
  window.addEventListener(PRIVACY_EVENT, onStoreChange);
  return () => {
    window.removeEventListener("storage", handleStorage);
    window.removeEventListener(PRIVACY_EVENT, onStoreChange);
  };
}

function getPrivacySnapshot(): boolean {
  try {
    return window.sessionStorage.getItem(PRIVACY_STORAGE_KEY) !== "false";
  } catch {
    return true;
  }
}

function getPrivacyServerSnapshot(): boolean {
  return true;
}

export function PrivacyProvider({ children }: { children: React.ReactNode }) {
  const isPrivacyMode = useSyncExternalStore(
    subscribePrivacy,
    getPrivacySnapshot,
    getPrivacyServerSnapshot
  );

  const setPrivacyMode = useCallback((enabled: boolean) => {
    try {
      window.sessionStorage.setItem(PRIVACY_STORAGE_KEY, String(enabled));
    } catch {
      // Ignore storage errors
    }
    window.dispatchEvent(new Event(PRIVACY_EVENT));
  }, []);

  const togglePrivacyMode = useCallback(() => {
    setPrivacyMode(!getPrivacySnapshot());
  }, [setPrivacyMode]);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (isEditableElement(e.target)) return;
      if (e.key === "p" || e.key === "P") {
        e.preventDefault();
        togglePrivacyMode();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [togglePrivacyMode]);

  return (
    <PrivacyContext.Provider value={{ isPrivacyMode, setPrivacyMode, togglePrivacyMode }}>
      {children}
    </PrivacyContext.Provider>
  );
}

export function usePrivacy(): PrivacyContextValue {
  const ctx = useContext(PrivacyContext);
  if (!ctx) {
    throw new Error("usePrivacy must be used within a PrivacyProvider");
  }
  return ctx;
}
