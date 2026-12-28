"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  CheckCircle2,
  Circle,
  Code2,
  ListChecks,
  Plus,
  RefreshCw,
  Save,
  Sparkles,
  Trash2,
} from "lucide-react";
import { Badge, Button, Card, EmptyState, Modal } from "@/components/ui";
import { ThesisBlockEditor } from "@/components/editor";
import {
  InlineMarkdown,
  TradeModal,
  formatShortDate,
} from "@/components/shared";
import {
  REQUIRED_THESIS_QUESTIONS,
  buildRequiredThesisQuestionsTemplate,
  evaluateRequiredThesisQuestions,
} from "@/lib/thesis-markdown";
import { useAppState } from "@/contexts/AppStateContext";
import { useToast } from "@/contexts/ToastContext";
import type {
  AiDiffLine,
  CompanyDetailResponse,
  CompanyStatus,
  ThesisDocument,
  ThesisMetaInfo,
} from "@/lib/types";

export interface CompanyThesisTabProps {
  data: CompanyDetailResponse;
  onThesisUpdated: (nextThesis: ThesisDocument) => void;
  onRefresh: () => void;
}

function daysSince(iso: string): number | null {
  const ts = Date.parse(iso.slice(0, 10));
  if (Number.isNaN(ts)) return null;
  return Math.max(0, Math.floor((Date.now() - ts) / (24 * 60 * 60 * 1000)));
}

function normalizeHeadingKey(heading: string): string {
  return heading.replace(/\s+/g, " ").trim().toLowerCase();
}

function findMissingQuestionHeadings(markdown: string) {
  const existingHeadings = new Set<string>();
  for (const line of markdown.split(/\r?\n/)) {
    const match = line.match(/^##\s+(.+)$/);
    if (match) {
      existingHeadings.add(normalizeHeadingKey(match[1]));
    }
  }
  return REQUIRED_THESIS_QUESTIONS.filter(
    (q) => !existingHeadings.has(normalizeHeadingKey(q.heading))
  );
}

function buildQuestionSectionTemplate(
  id: (typeof REQUIRED_THESIS_QUESTIONS)[number]["id"]
): string {
  const q = REQUIRED_THESIS_QUESTIONS.find((item) => item.id === id);
  if (!q) return "";
  if (id === "kpis") {
    return `## ${q.heading}\n- 1. \n- 2. \n- 3. `;
  }
  if (id === "risk") {
    return `## ${q.heading}\n> Risk/reward må være god.\n\n- `;
  }
  return `## ${q.heading}\n- `;
}

function insertSectionsIntoRawMarkdown(raw: string, snippet: string): string {
  const cleanSnippet = snippet.trim();
  if (!cleanSnippet) return raw;
  const trimmed = raw.trimEnd();
  if (!trimmed) return `${cleanSnippet}\n`;

  // Insert before ## Salgsregler / ## Beslutningslogg if present so fixed bottom sections stay at the end
  const markerMatch = trimmed.match(/\n##\s+(?:Salgsregler|Kill criteria|Beslutningslogg)\b/i);
  if (markerMatch && typeof markerMatch.index === "number") {
    const before = trimmed.slice(0, markerMatch.index).trimEnd();
    const after = trimmed.slice(markerMatch.index).trimStart();
    return `${before}\n\n${cleanSnippet}\n\n${after}\n`;
  }
  return `${trimmed}\n\n${cleanSnippet}\n`;
}

function getInitialStructured(thesis: ThesisDocument, ticker: string, name: string) {
  if (thesis.structured) {
    return {
      titleHeading: thesis.structured.titleHeading,
      coreThesis: thesis.structured.coreThesis,
      killCriteria: thesis.structured.killCriteria,
      decisionLog: thesis.structured.decisionLog,
      organicBodyMarkdown: thesis.structured.organicBodyMarkdown,
    };
  }
  return {
    titleHeading: `# ${name} (${ticker})`,
    coreThesis: thesis.sections.coreThesis,
    killCriteria: thesis.sections.killCriteria,
    decisionLog: thesis.sections.decisionLog.map((d) => d.rawLine),
    organicBodyMarkdown: thesis.content,
  };
}

const THESIS_DRAFT_PREFIX = "aksjeoversikt-thesis-draft:";
const AUTOSAVE_DELAY_MS = 1500;

interface ThesisDraft {
  baseContent: string;
  showRawMarkdown: boolean;
  status: CompanyStatus;
  coreThesis: string;
  killCriteria: string[];
  decisionLogRaw: string[];
  organicBody: string;
  rawContentDraft: string;
  savedAt: number;
}

function readThesisDraft(ticker: string): ThesisDraft | null {
  try {
    const raw = window.localStorage.getItem(`${THESIS_DRAFT_PREFIX}${ticker}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ThesisDraft>;
    if (
      typeof parsed.baseContent !== "string" ||
      typeof parsed.organicBody !== "string" ||
      typeof parsed.coreThesis !== "string"
    ) {
      return null;
    }
    return parsed as ThesisDraft;
  } catch {
    return null;
  }
}

function writeThesisDraft(ticker: string, draft: ThesisDraft): void {
  try {
    window.localStorage.setItem(
      `${THESIS_DRAFT_PREFIX}${ticker}`,
      JSON.stringify(draft)
    );
  } catch {
    // Ignore storage quota / access errors
  }
}

function clearThesisDraft(ticker: string): void {
  try {
    window.localStorage.removeItem(`${THESIS_DRAFT_PREFIX}${ticker}`);
  } catch {
    // Ignore storage errors
  }
}

export function CompanyThesisTab({
  data,
  onThesisUpdated,
  onRefresh,
}: CompanyThesisTabProps) {
  const { bumpDataVersion } = useAppState();
  const toast = useToast();

  const { company, thesis, quote } = data;
  const initParts = useMemo(
    () => getInitialStructured(thesis, company.ticker, company.name),
    [thesis, company.ticker, company.name]
  );

  // Structured frontmatter & fixed disciplined fields (target_weight_pct & conviction removed from UI in v1.3)
  const [status, setStatus] = useState<CompanyStatus>(thesis.frontmatter.status);
  const [coreThesis, setCoreThesis] = useState<string>(initParts.coreThesis);
  const [killCriteria, setKillCriteria] = useState<string[]>(initParts.killCriteria);
  const [newKillItem, setNewKillItem] = useState<string>("");
  const [decisionLogRaw, setDecisionLogRaw] = useState<string[]>(initParts.decisionLog);
  const [organicBody, setOrganicBody] = useState<string>(initParts.organicBodyMarkdown);

  // Raw markdown escape hatch toggle
  const [showRawMarkdown, setShowRawMarkdown] = useState(false);
  const [rawContentDraft, setRawContentDraft] = useState<string>(thesis.content);

  // Save & modal state
  const [saving, setSaving] = useState(false);
  const [showIncompleteWarning, setShowIncompleteWarning] = useState(false);
  const [checkingDisk, setCheckingDisk] = useState(false);
  const [isTradeOpen, setIsTradeOpen] = useState(false);

  const isIndexFund = company.asset_type === "index_fund";
  const activeEditorMarkdown = showRawMarkdown ? rawContentDraft : organicBody;

  const questionStatus = useMemo(
    () => evaluateRequiredThesisQuestions(activeEditorMarkdown),
    [activeEditorMarkdown]
  );

  const missingQuestionHeadings = useMemo(
    () => findMissingQuestionHeadings(activeEditorMarkdown),
    [activeEditorMarkdown]
  );

  const unansweredQuestions = useMemo(
    () => questionStatus.items.filter((item) => !item.answered),
    [questionStatus]
  );

  const displayIncompleteWarning =
    !isIndexFund &&
    showIncompleteWarning &&
    questionStatus.answeredCount < questionStatus.totalCount;

  // Quick manual decision log entry
  const [isAddLogOpen, setIsAddLogOpen] = useState(false);
  const [newLogAction, setNewLogAction] = useState("Gjennomgang");
  const [newLogNote, setNewLogNote] = useState("");
  const [savingLog, setSavingLog] = useState(false);

  // Live reload from disk state
  const knownHashRef = useRef<string | null>(null);
  const [diskUpdateBanner, setDiskUpdateBanner] = useState(false);

  // Opt-in AI merge drawer state (completely hidden when GEMINI_API_KEY is unset)
  const [aiEnabled, setAiEnabled] = useState(false);
  const [isAiDrawerOpen, setIsAiDrawerOpen] = useState(false);
  const [aiInstruction, setAiInstruction] = useState("");
  const [aiSnippet, setAiSnippet] = useState("");
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiProposal, setAiProposal] = useState<{
    proposedMarkdown: string;
    summary: string;
    diffLines: AiDiffLine[];
  } | null>(null);

  const isDirty = useMemo(() => {
    if (showRawMarkdown) {
      return (
        rawContentDraft !== thesis.content ||
        status !== thesis.frontmatter.status
      );
    }
    return (
      status !== thesis.frontmatter.status ||
      coreThesis !== initParts.coreThesis ||
      organicBody !== initParts.organicBodyMarkdown ||
      JSON.stringify(killCriteria) !== JSON.stringify(initParts.killCriteria) ||
      JSON.stringify(decisionLogRaw) !== JSON.stringify(initParts.decisionLog)
    );
  }, [
    showRawMarkdown,
    rawContentDraft,
    thesis,
    status,
    coreThesis,
    organicBody,
    killCriteria,
    decisionLogRaw,
    initParts,
  ]);

  const isDirtyRef = useRef(isDirty);
  useEffect(() => {
    isDirtyRef.current = isDirty;
  }, [isDirty]);

  // Restore unsaved localStorage draft on mount if present
  const restoredDraftTickerRef = useRef<string | null>(null);
  useEffect(() => {
    if (restoredDraftTickerRef.current === company.ticker) return;
    restoredDraftTickerRef.current = company.ticker;
    const draft = readThesisDraft(company.ticker);
    if (!draft) return;
    const hasDiff = draft.showRawMarkdown
      ? draft.rawContentDraft !== thesis.content ||
        draft.status !== thesis.frontmatter.status
      : draft.status !== thesis.frontmatter.status ||
        draft.coreThesis !== initParts.coreThesis ||
        draft.organicBody !== initParts.organicBodyMarkdown ||
        JSON.stringify(draft.killCriteria) !== JSON.stringify(initParts.killCriteria) ||
        JSON.stringify(draft.decisionLogRaw) !== JSON.stringify(initParts.decisionLog);

    if (!hasDiff) {
      clearThesisDraft(company.ticker);
      return;
    }

    const timer = window.setTimeout(() => {
      setStatus(draft.status);
      setCoreThesis(draft.coreThesis);
      setKillCriteria(
        Array.isArray(draft.killCriteria) ? draft.killCriteria : initParts.killCriteria
      );
      setDecisionLogRaw(
        Array.isArray(draft.decisionLogRaw) ? draft.decisionLogRaw : initParts.decisionLog
      );
      setOrganicBody(draft.organicBody);
      setRawContentDraft(draft.rawContentDraft ?? thesis.content);
      setShowRawMarkdown(Boolean(draft.showRawMarkdown));
      toast.info(
        "Utkast gjenopprettet",
        `Ulagrede endringer for ${company.ticker} ble hentet tilbake.`
      );
    }, 0);
    return () => window.clearTimeout(timer);
  }, [company.ticker, initParts, thesis.content, thesis.frontmatter.status, toast]);

  // Keep localStorage draft synced whenever there are unsaved edits
  useEffect(() => {
    if (!isDirty) return;
    writeThesisDraft(company.ticker, {
      baseContent: thesis.content,
      showRawMarkdown,
      status,
      coreThesis,
      killCriteria,
      decisionLogRaw,
      organicBody,
      rawContentDraft,
      savedAt: Date.now(),
    });
  }, [
    isDirty,
    company.ticker,
    thesis.content,
    showRawMarkdown,
    status,
    coreThesis,
    killCriteria,
    decisionLogRaw,
    organicBody,
    rawContentDraft,
  ]);

  const syncStateFromThesis = useCallback(
    (doc: ThesisDocument) => {
      const parts = getInitialStructured(doc, company.ticker, company.name);
      setStatus(doc.frontmatter.status);
      setCoreThesis(parts.coreThesis);
      setKillCriteria(parts.killCriteria);
      setDecisionLogRaw(parts.decisionLog);
      setOrganicBody(parts.organicBodyMarkdown);
      setRawContentDraft(doc.content);
      setDiskUpdateBanner(false);
    },
    [company.ticker, company.name]
  );

  // Sync when parent thesis updates (e.g. after TradeModal auto-logs a trade)
  const prevThesisContentRef = useRef(thesis.content);
  useEffect(() => {
    if (thesis.content !== prevThesisContentRef.current && !isDirtyRef.current) {
      prevThesisContentRef.current = thesis.content;
      syncStateFromThesis(thesis);
    }
  }, [thesis, syncStateFromThesis]);

  // Check optional AI assist availability once per ticker
  useEffect(() => {
    let active = true;
    fetch(`/api/companies/${encodeURIComponent(company.ticker)}/thesis/ai-assist`)
      .then((res) => (res.ok ? res.json() : null))
      .then((payload: { enabled?: boolean } | null) => {
        if (active && payload && typeof payload.enabled === "boolean") {
          setAiEnabled(payload.enabled);
        }
      })
      .catch(() => {
        if (active) setAiEnabled(false);
      });
    return () => {
      active = false;
    };
  }, [company.ticker]);

  // Event-driven disk check (on mount baseline + window focus + tab visible + manual button — ZERO setInterval polling!)
  const reloadFromDisk = useCallback(async () => {
    try {
      const res = await fetch(
        `/api/companies/${encodeURIComponent(company.ticker)}?range=1M`
      );
      if (!res.ok) return;
      const detail = (await res.json()) as CompanyDetailResponse;
      prevThesisContentRef.current = detail.thesis.content;
      onThesisUpdated(detail.thesis);
      syncStateFromThesis(detail.thesis);
      toast.info("Tese oppdatert fra disk", `${company.ticker}/thesis.md ble lastet inn på nytt.`);
    } catch {
      // Ignore silent reload errors
    }
  }, [company.ticker, onThesisUpdated, syncStateFromThesis, toast]);

  const checkDiskMetaSilent = useCallback(
    async (notifyIfUnchanged: boolean) => {
      try {
        const res = await fetch(
          `/api/companies/${encodeURIComponent(company.ticker)}/thesis/meta`
        );
        if (!res.ok) return;
        const meta = (await res.json()) as ThesisMetaInfo;
        if (knownHashRef.current === null) {
          knownHashRef.current = meta.hash;
          if (notifyIfUnchanged) {
            toast.info("Oppdatert", "Ingen nyere endringer funnet på disk.");
          }
          return;
        }
        if (meta.hash !== knownHashRef.current) {
          knownHashRef.current = meta.hash;
          if (isDirtyRef.current) {
            setDiskUpdateBanner(true);
          } else {
            await reloadFromDisk();
          }
        } else if (notifyIfUnchanged) {
          toast.info(
            "Ingen endringer på disk",
            `${company.ticker}/thesis.md er allerede synkronisert.`
          );
        }
      } catch {
        // Ignore transient check failures
      }
    },
    [company.ticker, reloadFromDisk, toast]
  );

  const handleManualCheckDisk = useCallback(async () => {
    setCheckingDisk(true);
    try {
      await checkDiskMetaSilent(true);
    } finally {
      setCheckingDisk(false);
    }
  }, [checkDiskMetaSilent]);

  useEffect(() => {
    knownHashRef.current = null;
    const controller = new AbortController();

    fetch(`/api/companies/${encodeURIComponent(company.ticker)}/thesis/meta`, {
      signal: controller.signal,
    })
      .then((res) => (res.ok ? (res.json() as Promise<ThesisMetaInfo>) : null))
      .then((meta) => {
        if (meta && knownHashRef.current === null) {
          knownHashRef.current = meta.hash;
        }
      })
      .catch(() => {
        // Ignore initial baseline failure
      });

    const handleFocus = () => {
      void checkDiskMetaSilent(false);
    };
    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        void checkDiskMetaSilent(false);
      }
    };

    window.addEventListener("focus", handleFocus);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      controller.abort();
      window.removeEventListener("focus", handleFocus);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [company.ticker, checkDiskMetaSilent]);

  const handleInsertRequiredQuestions = () => {
    if (missingQuestionHeadings.length === 0) return;
    const snippet =
      missingQuestionHeadings.length === REQUIRED_THESIS_QUESTIONS.length
        ? buildRequiredThesisQuestionsTemplate()
        : missingQuestionHeadings.map((q) => buildQuestionSectionTemplate(q.id)).join("\n\n");

    if (showRawMarkdown) {
      setRawContentDraft((prev) => insertSectionsIntoRawMarkdown(prev, snippet));
    } else {
      setOrganicBody((prev) => {
        const trimmed = prev.trim();
        return trimmed ? `${trimmed}\n\n${snippet}` : snippet;
      });
    }
    toast.info(
      "Kjernespørsmål satt inn",
      missingQuestionHeadings.length === REQUIRED_THESIS_QUESTIONS.length
        ? "Alle 5 obligatoriske tese-spørsmål er lagt til uten å slette eksisterende notater."
        : `${missingQuestionHeadings.length} manglende spørsmål lagt til i tesen.`
    );
  };

  const buildSavePayload = useCallback(() => {
    const frontmatterPayload = {
      status,
      last_updated: new Date().toISOString().slice(0, 10),
    };

    return showRawMarkdown
      ? {
          frontmatter: frontmatterPayload,
          content: rawContentDraft,
        }
      : {
          frontmatter: frontmatterPayload,
          titleHeading: initParts.titleHeading,
          coreThesis: coreThesis.trim(),
          killCriteria: killCriteria.map((k) => k.trim()).filter(Boolean),
          decisionLog: decisionLogRaw,
          organicBodyMarkdown: organicBody,
        };
  }, [
    status,
    showRawMarkdown,
    rawContentDraft,
    initParts.titleHeading,
    coreThesis,
    killCriteria,
    decisionLogRaw,
    organicBody,
  ]);

  const latestSavePayloadRef = useRef(buildSavePayload());
  useEffect(() => {
    latestSavePayloadRef.current = buildSavePayload();
  }, [buildSavePayload]);

  const latestStateRef = useRef({
    status,
    coreThesis,
    killCriteria,
    decisionLogRaw,
    organicBody,
    rawContentDraft,
    showRawMarkdown,
  });
  useEffect(() => {
    latestStateRef.current = {
      status,
      coreThesis,
      killCriteria,
      decisionLogRaw,
      organicBody,
      rawContentDraft,
      showRawMarkdown,
    };
  }, [
    status,
    coreThesis,
    killCriteria,
    decisionLogRaw,
    organicBody,
    rawContentDraft,
    showRawMarkdown,
  ]);

  const executeSave = useCallback(
    async (options?: { silent?: boolean }) => {
      const silent = Boolean(options?.silent);
      setSaving(true);
      const sentSnapshot = JSON.stringify({
        status,
        coreThesis,
        killCriteria,
        decisionLogRaw,
        organicBody,
        rawContentDraft,
        showRawMarkdown,
      });

      try {
        const bodyPayload = buildSavePayload();

        const res = await fetch(
          `/api/companies/${encodeURIComponent(company.ticker)}/thesis`,
          {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(bodyPayload),
          }
        );

        const body = (await res.json().catch(() => ({}))) as {
          thesis?: ThesisDocument;
          backupMirror?: { mirrored?: boolean; path?: string; error?: string };
          error?: string;
        };

        if (!res.ok || !body.thesis) {
          toast.error(
            silent ? "Kunne ikke autolagre tese" : "Kunne ikke lagre tese",
            body.error ?? (silent ? "Utkastet er bevart lokalt i nettleseren." : undefined)
          );
          return;
        }

        // Refresh known meta hash so our own save doesn't trigger live reload banner
        const metaRes = await fetch(
          `/api/companies/${encodeURIComponent(company.ticker)}/thesis/meta`
        ).catch(() => null);
        if (metaRes?.ok) {
          const meta = (await metaRes.json()) as ThesisMetaInfo;
          knownHashRef.current = meta.hash;
        }

        prevThesisContentRef.current = body.thesis.content;
        onThesisUpdated(body.thesis);

        const currentSnapshot = JSON.stringify({
          status: latestStateRef.current.status,
          coreThesis: latestStateRef.current.coreThesis,
          killCriteria: latestStateRef.current.killCriteria,
          decisionLogRaw: latestStateRef.current.decisionLogRaw,
          organicBody: latestStateRef.current.organicBody,
          rawContentDraft: latestStateRef.current.rawContentDraft,
          showRawMarkdown: latestStateRef.current.showRawMarkdown,
        });

        if (currentSnapshot === sentSnapshot) {
          clearThesisDraft(company.ticker);
          if (!silent) {
            syncStateFromThesis(body.thesis);
          }
        }

        if (!silent) {
          setShowIncompleteWarning(false);
          if (body.backupMirror?.mirrored === true) {
            toast.success(
              "Tese lagret og speilet til Google Disk",
              `${company.ticker}/thesis.md er oppdatert.`
            );
          } else {
            toast.success("Tese lagret", `${company.ticker}/thesis.md er oppdatert.`);
          }
          bumpDataVersion();
        }
      } catch {
        toast.error(
          silent ? "Nettverksfeil ved autolagring" : "Nettverksfeil",
          silent
            ? "Utkastet er fortsatt bevart lokalt i nettleseren."
            : "Kunne ikke lagre endringer til thesis.md."
        );
      } finally {
        setSaving(false);
      }
    },
    [
      buildSavePayload,
      bumpDataVersion,
      company.ticker,
      coreThesis,
      decisionLogRaw,
      killCriteria,
      onThesisUpdated,
      organicBody,
      rawContentDraft,
      showRawMarkdown,
      status,
      syncStateFromThesis,
      toast,
    ]
  );

  // Debounced autosave to disk so edits are never lost when leaving without clicking Save
  useEffect(() => {
    if (!isDirty || saving) return;
    const timer = window.setTimeout(() => {
      void executeSave({ silent: true });
    }, AUTOSAVE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [isDirty, saving, executeSave]);

  // Warn on tab close/reload if unsaved edits haven't finished flushing, and flush on unmount
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (isDirtyRef.current) {
        e.preventDefault();
      }
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    const ticker = company.ticker;
    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
      if (isDirtyRef.current) {
        void fetch(`/api/companies/${encodeURIComponent(ticker)}/thesis`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(latestSavePayloadRef.current),
          keepalive: true,
        })
          .then((res) => {
            if (res.ok) clearThesisDraft(ticker);
          })
          .catch(() => {
            // Draft remains safely in localStorage for recovery on next open
          });
      }
    };
  }, [company.ticker]);

  const handleSave = () => {
    if (!isIndexFund && questionStatus.answeredCount < questionStatus.totalCount) {
      setShowIncompleteWarning(true);
      return;
    }
    void executeSave();
  };

  // Kill criteria helpers
  const handleAddKillItem = () => {
    const clean = newKillItem.trim();
    if (!clean) return;
    setKillCriteria((prev) => [...prev, clean]);
    setNewKillItem("");
  };

  const moveKillItem = (idx: number, dir: -1 | 1) => {
    setKillCriteria((prev) => {
      const target = idx + dir;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(idx, 1);
      copy.splice(target, 0, item);
      return copy;
    });
  };

  const removeKillItem = (idx: number) => {
    setKillCriteria((prev) => prev.filter((_, i) => i !== idx));
  };

  // Quick add manual decision log entry
  const handleAddDecisionLogEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newLogNote.trim()) return;
    const todayIso = new Date().toISOString().slice(0, 10);
    const bullet = `- **${todayIso} – ${newLogAction.trim() || "Notat"}:** ${newLogNote.trim()}`;
    const nextLog = [bullet, ...decisionLogRaw];

    setSavingLog(true);
    try {
      const res = await fetch(
        `/api/companies/${encodeURIComponent(company.ticker)}/thesis`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            frontmatter: {
              status,
              last_updated: todayIso,
            },
            titleHeading: initParts.titleHeading,
            coreThesis: coreThesis.trim(),
            killCriteria: killCriteria.map((k) => k.trim()).filter(Boolean),
            decisionLog: nextLog,
            organicBodyMarkdown: organicBody,
          }),
        }
      );

      const body = (await res.json().catch(() => ({}))) as {
        thesis?: ThesisDocument;
        error?: string;
      };
      if (!res.ok || !body.thesis) {
        toast.error("Kunne ikke lagre loggføring", body.error);
        return;
      }

      prevThesisContentRef.current = body.thesis.content;
      onThesisUpdated(body.thesis);
      syncStateFromThesis(body.thesis);
      setNewLogNote("");
      setIsAddLogOpen(false);
      toast.success("Loggføring lagt til", "Lagt til øverst i Beslutningslogg.");
      bumpDataVersion();
    } catch {
      toast.error("Nettverksfeil", "Kunne ikke lagre loggføring.");
    } finally {
      setSavingLog(false);
    }
  };

  // Opt-in AI merge request
  const handleRunAiAssist = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!aiInstruction.trim()) return;
    setAiLoading(true);
    setAiError(null);
    setAiProposal(null);
    try {
      const res = await fetch(
        `/api/companies/${encodeURIComponent(company.ticker)}/thesis/ai-assist`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            instruction: aiInstruction.trim(),
            snippet: aiSnippet.trim() || undefined,
            currentMarkdown: organicBody,
          }),
        }
      );

      const body = (await res.json().catch(() => ({}))) as {
        proposedMarkdown?: string;
        summary?: string;
        diffLines?: AiDiffLine[];
        error?: string;
      };

      if (!res.ok || !body.proposedMarkdown) {
        setAiError(body.error ?? "Kunne ikke generere AI-forslag.");
        return;
      }

      setAiProposal({
        proposedMarkdown: body.proposedMarkdown,
        summary: body.summary ?? "Forslag klart for gjennomgang.",
        diffLines: body.diffLines ?? [],
      });
    } catch {
      setAiError("Nettverksfeil ved forespørsel til AI-assistent.");
    } finally {
      setAiLoading(false);
    }
  };

  const ageDays = daysSince(thesis.frontmatter.last_updated);
  const isStale = ageDays !== null && ageDays > 150;

  const inputClass =
    "h-8 px-2.5 rounded-[6px] bg-control border border-hairline text-[12.5px] text-primary focus:outline-none focus:border-accent tabular-nums-lining";

  return (
    <div className="space-y-3">
      {/* Live-reload disk conflict banner (only shown if edited externally while dirty) */}
      {diskUpdateBanner && (
        <div
          data-testid="thesis-disk-update-banner"
          className="px-4 py-2.5 rounded-[8px] bg-warning-soft border border-warning/35 flex flex-wrap items-center justify-between gap-2 text-[12.5px] text-warning"
        >
          <span>
            <strong>thesis.md</strong> ble oppdatert på disk (f.eks. av Antigravity). Vil du laste inn siste versjon?
          </span>
          <div className="flex items-center gap-2">
            <Button
              size="xs"
              variant="ghost"
              onClick={() => setDiskUpdateBanner(false)}
            >
              Behold mine endringer
            </Button>
            <Button
              size="xs"
              variant="primary"
              leftIcon={<RefreshCw className="h-3 w-3" />}
              onClick={() => void reloadFromDisk()}
            >
              Last inn
            </Button>
          </div>
        </div>
      )}

      {/* Top Frontmatter & Action Bar (flat, zero card-in-card) */}
      <section className="bg-surface border border-hairline rounded-[8px] px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 text-[12px] tabular-nums-lining">
          <label className="flex items-center gap-1.5 text-secondary">
            <span>Status</span>
            <select
              aria-label="Status"
              value={status}
              onChange={(e) => setStatus(e.target.value as CompanyStatus)}
              className={inputClass}
            >
              <option value="portfolio">Portefølje</option>
              <option value="watchlist">Watchlist</option>
            </select>
          </label>

          <div className="hidden lg:flex items-center gap-1.5 pl-2 border-l border-divider text-[12px]">
            <span className="text-muted">Oppdatert:</span>
            <span className={isStale ? "text-warning font-medium" : "text-secondary"}>
              {formatShortDate(thesis.frontmatter.last_updated)}
            </span>
            {isStale && <AlertTriangle className="h-3.5 w-3.5 text-warning" />}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {aiEnabled && (
            <Button
              variant="secondary"
              size="sm"
              data-testid="thesis-ai-assist-btn"
              leftIcon={<Sparkles className="h-3.5 w-3.5 text-accent-text" />}
              onClick={() => {
                setAiError(null);
                setAiProposal(null);
                setIsAiDrawerOpen(true);
              }}
            >
              Flett inn med AI
            </Button>
          )}

          <Button
            variant="ghost"
            size="sm"
            data-testid="check-thesis-disk-btn"
            loading={checkingDisk}
            leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
            onClick={() => void handleManualCheckDisk()}
            title="Sjekk om thesis.md ble endret eksternt på disk"
          >
            Sjekk disk
          </Button>

          <Button
            variant="ghost"
            size="sm"
            data-testid="toggle-raw-markdown-btn"
            leftIcon={<Code2 className="h-3.5 w-3.5" />}
            onClick={() => {
              if (!showRawMarkdown) {
                setRawContentDraft(thesis.content);
              }
              setShowRawMarkdown((v) => !v);
            }}
          >
            {showRawMarkdown ? "Blokk-editor" : "Vis rå Markdown"}
          </Button>

          <Button
            variant="primary"
            size="sm"
            data-testid="save-thesis-btn"
            loading={saving}
            disabled={!isDirty && !saving}
            leftIcon={<Save className="h-3.5 w-3.5" />}
            onClick={handleSave}
          >
            {isDirty ? "Lagre tese" : "Lagret"}
          </Button>
        </div>
      </section>

      {/* Required 5 Norwegian thesis questions checklist strip (hidden for index funds) */}
      {!isIndexFund && (
        <section
          data-testid="thesis-required-questions-strip"
          aria-label="Sjekkliste for 5 obligatoriske tese-spørsmål"
          className="bg-surface border border-hairline rounded-[8px] px-4 py-2.5 space-y-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 min-w-0">
              <span
                className={`text-[12px] font-semibold tabular-nums-lining whitespace-nowrap ${
                  questionStatus.answeredCount === questionStatus.totalCount
                    ? "text-accent-text"
                    : "text-primary"
                }`}
              >
                Kjernespørsmål: {questionStatus.answeredCount} / {questionStatus.totalCount} besvart
              </span>

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                {questionStatus.items.map((item) => (
                  <span
                    key={item.id}
                    title={item.heading}
                    className={`inline-flex items-center gap-1.5 text-[11.5px] ${
                      item.answered ? "text-primary font-medium" : "text-secondary"
                    }`}
                  >
                    {item.answered ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-accent-text shrink-0" />
                    ) : (
                      <Circle className="h-3.5 w-3.5 text-muted shrink-0" />
                    )}
                    <span>{item.shortLabel}</span>
                  </span>
                ))}
              </div>
            </div>

            {missingQuestionHeadings.length > 0 && (
              <Button
                size="xs"
                variant="secondary"
                data-testid="insert-required-questions-btn"
                leftIcon={<ListChecks className="h-3.5 w-3.5" />}
                onClick={handleInsertRequiredQuestions}
              >
                Sett inn 5 spørsmål
              </Button>
            )}
          </div>

          {displayIncompleteWarning && (
            <div
              data-testid="thesis-incomplete-warning"
              className="pt-2.5 border-t border-divider flex flex-wrap items-center justify-between gap-3"
            >
              <div className="flex items-start gap-2 min-w-0 text-[12px]">
                <AlertTriangle className="h-4 w-4 text-warning shrink-0 mt-0.5" />
                <div className="space-y-0.5 min-w-0">
                  <div className="font-medium text-warning">
                    Minimumskrav: {unansweredQuestions.length} av {questionStatus.totalCount} kjernespørsmål mangler svar
                  </div>
                  <div className="text-secondary">
                    Gjenstår:{" "}
                    {unansweredQuestions.map((q) => q.shortLabel).join(", ")}.
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => setShowIncompleteWarning(false)}
                >
                  Fortsett å skrive
                </Button>
                <Button
                  size="xs"
                  variant="secondary"
                  data-testid="save-thesis-draft-btn"
                  loading={saving}
                  onClick={() => void executeSave()}
                >
                  Lagre utkast likevel
                </Button>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Main 2-column layout: Organic Thesis Workspace (8 cols) + Decision Log (4 cols) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        <div className="xl:col-span-8 space-y-3 min-w-0">
          {showRawMarkdown ? (
            <Card
              title="Rå Markdown (thesis.md)"
              subtitle={`companies/${company.ticker}/thesis.md · Direkteskriving uten blokk-parser`}
            >
              <textarea
                data-testid="thesis-editor-textarea"
                value={rawContentDraft}
                onChange={(e) => setRawContentDraft(e.target.value)}
                rows={24}
                className="w-full p-3 rounded-[6px] bg-canvas border border-hairline font-mono text-[12.5px] leading-relaxed text-primary focus:outline-none focus:border-accent resize-y"
              />
            </Card>
          ) : (
            <>
              {/* 1. Fixed Kjernetese input */}
              <Card
                title="Kjernetese"
                subtitle="1–2 presise setninger om hvorfor du eier eller følger selskapet"
                bodyClassName="px-4 py-3"
              >
                <textarea
                  data-testid="thesis-core-input"
                  rows={2}
                  value={coreThesis}
                  onChange={(e) => setCoreThesis(e.target.value)}
                  placeholder="Skriv kjernetesen kort og presist..."
                  className="w-full px-3 py-2 rounded-[6px] bg-canvas border border-hairline text-[13.5px] leading-relaxed text-primary placeholder:text-muted focus:outline-none focus:border-accent resize-y"
                />
              </Card>

              {/* 2. Organic Notion-like Tiptap Block Editor */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between px-1">
                  <h2 className="text-[12.5px] font-semibold text-primary">
                    Analyse &amp; Notater
                  </h2>
                  <span className="text-[11px] text-muted font-mono">
                    companies/{company.ticker}/thesis.md
                  </span>
                </div>
                <ThesisBlockEditor
                  ticker={company.ticker}
                  markdown={organicBody}
                  onChange={setOrganicBody}
                />
              </div>

              {/* 3. Disciplined Salgsregler (Kill criteria) list */}
              <Card
                title="Salgsregler (Kill criteria)"
                subtitle="Forhåndsdefinerte betingelser som skal utløse salg — redigeres uten rå Markdown"
                bodyClassName="px-4 py-3 space-y-2.5"
              >
                {killCriteria.length > 0 && (
                  <ul className="divide-y divide-divider">
                    {killCriteria.map((criterion, idx) => (
                      <li
                        key={idx}
                        className="py-1.5 flex items-center gap-2 group"
                      >
                        <span className="h-1.5 w-1.5 rounded-full bg-warning shrink-0" />
                        <input
                          type="text"
                          value={criterion}
                          onChange={(e) =>
                            setKillCriteria((prev) =>
                              prev.map((item, i) => (i === idx ? e.target.value : item))
                            )
                          }
                          aria-label={`Salgsregel ${idx + 1}`}
                          className="flex-1 min-w-0 h-8 px-2 rounded-[5px] bg-transparent hover:bg-control/50 focus:bg-control border border-transparent focus:border-accent text-[12.5px] text-primary focus:outline-none"
                        />
                        <div className="flex items-center gap-0.5 shrink-0 opacity-60 group-hover:opacity-100 transition-opacity">
                          <button
                            type="button"
                            title="Flytt opp"
                            disabled={idx === 0}
                            onClick={() => moveKillItem(idx, -1)}
                            className="p-1 rounded hover:bg-control text-secondary hover:text-primary disabled:opacity-30 cursor-pointer"
                          >
                            <ArrowUp className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            title="Flytt ned"
                            disabled={idx === killCriteria.length - 1}
                            onClick={() => moveKillItem(idx, 1)}
                            className="p-1 rounded hover:bg-control text-secondary hover:text-primary disabled:opacity-30 cursor-pointer"
                          >
                            <ArrowDown className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            title="Slett salgsregel"
                            onClick={() => removeKillItem(idx)}
                            className="p-1 rounded hover:bg-negative-soft text-secondary hover:text-negative cursor-pointer"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}

                <div className="flex items-center gap-2 pt-1">
                  <input
                    type="text"
                    data-testid="new-kill-criterion-input"
                    value={newKillItem}
                    onChange={(e) => setNewKillItem(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        handleAddKillItem();
                      }
                    }}
                    placeholder="Legg til ny salgsregel (kill criterion)..."
                    className="flex-1 h-8 px-2.5 rounded-[6px] bg-control border border-hairline text-[12.5px] text-primary placeholder:text-muted focus:outline-none focus:border-accent"
                  />
                  <Button
                    size="sm"
                    variant="secondary"
                    data-testid="add-kill-criterion-btn"
                    leftIcon={<Plus className="h-3.5 w-3.5" />}
                    onClick={handleAddKillItem}
                  >
                    Legg til
                  </Button>
                </div>
              </Card>
            </>
          )}
        </div>

        {/* Right Panel: Beslutningslogg */}
        <Card
          title="Beslutningslogg"
          subtitle="Kronologisk logg over handler og vurderinger"
          action={
            <div className="flex items-center gap-1.5">
              <Button
                size="xs"
                variant="secondary"
                data-testid="thesis-new-log-btn"
                onClick={() => setIsAddLogOpen(true)}
              >
                + Logg
              </Button>
              <Button
                size="xs"
                variant="primary"
                data-testid="thesis-new-trade-btn"
                leftIcon={<Plus className="h-3 w-3" />}
                onClick={() => setIsTradeOpen(true)}
              >
                Handel
              </Button>
            </div>
          }
          className="xl:col-span-4 min-w-0"
          noPadding
        >
          {thesis.sections.decisionLog.length === 0 ? (
            <EmptyState
              icon={<Check className="h-4 w-4" />}
              title="Ingen beslutninger logget"
              description="Registrer en handel med begrunnelse eller legg inn en manuell loggføring."
            />
          ) : (
            <ul className="divide-y divide-divider">
              {thesis.sections.decisionLog.map((entry, idx) => (
                <li key={`${entry.date}-${idx}`} className="px-4 py-3 space-y-1">
                  <div className="flex items-center justify-between gap-2 text-[11.5px] tabular-nums-lining">
                    <span className="text-muted">{formatShortDate(entry.date)}</span>
                    <Badge
                      variant={
                        entry.action.toLowerCase().includes("salg")
                          ? "negative"
                          : entry.action.toLowerCase().includes("kjøp") ||
                              entry.action.toLowerCase().includes("utbytte")
                            ? "positive"
                            : "neutral"
                      }
                    >
                      {entry.action}
                    </Badge>
                  </div>
                  {entry.details && (
                    <div className="text-[12px] font-medium text-primary tabular-nums-lining">
                      {entry.details}
                    </div>
                  )}
                  {entry.note && (
                    <p className="text-[12px] text-secondary leading-relaxed">
                      <InlineMarkdown text={entry.note} />
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {/* Add Manual Decision Log Modal */}
      <Modal
        open={isAddLogOpen}
        onClose={() => setIsAddLogOpen(false)}
        title={`Ny loggføring — ${company.ticker}`}
        subtitle="Legges øverst under ## Beslutningslogg i thesis.md"
        size="sm"
      >
        {isAddLogOpen && (
          <form onSubmit={handleAddDecisionLogEntry} className="space-y-4">
            <div>
              <label
                htmlFor="log-action-input"
                className="block text-[11.5px] font-medium text-secondary mb-1"
              >
                Hendelse / stikkord
              </label>
              <input
                id="log-action-input"
                type="text"
                value={newLogAction}
                onChange={(e) => setNewLogAction(e.target.value)}
                placeholder="f.eks. Gjennomgang, Hold, Kapitalmarkedsdag"
                required
                className="w-full h-9 px-2.5 rounded-[6px] bg-control border border-hairline text-[13px] text-primary"
              />
            </div>
            <div>
              <label
                htmlFor="log-note-input"
                className="block text-[11.5px] font-medium text-secondary mb-1"
              >
                Begrunnelse / observasjon
              </label>
              <textarea
                id="log-note-input"
                rows={4}
                value={newLogNote}
                onChange={(e) => setNewLogNote(e.target.value)}
                placeholder="Hva lærte du eller hvorfor holder/endrer du synet?"
                required
                autoFocus
                className="w-full px-2.5 py-2 rounded-[6px] bg-control border border-hairline text-[13px] text-primary placeholder:text-muted focus:outline-none focus:border-accent resize-y"
              />
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-divider">
              <Button type="button" variant="secondary" onClick={() => setIsAddLogOpen(false)}>
                Avbryt
              </Button>
              <Button type="submit" variant="primary" loading={savingLog}>
                Legg til i logg
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Optional Opt-in AI Assist Drawer (only reachable when GEMINI_API_KEY is configured) */}
      <Modal
        open={isAiDrawerOpen}
        onClose={() => setIsAiDrawerOpen(false)}
        title={`Flett inn med AI — ${company.ticker}`}
        subtitle="Foreslår endringer i tesen uten å lagre til disk før du godkjenner"
        size="lg"
      >
        {isAiDrawerOpen && (
          <div className="space-y-4">
            <form onSubmit={handleRunAiAssist} className="space-y-3">
              <div>
                <label
                  htmlFor="ai-instruction"
                  className="block text-[11.5px] font-medium text-secondary mb-1"
                >
                  Hva vil du oppdatere eller flette inn?
                </label>
                <input
                  id="ai-instruction"
                  type="text"
                  value={aiInstruction}
                  onChange={(e) => setAiInstruction(e.target.value)}
                  placeholder="f.eks. Flett inn nye tall fra Q3 under katalysatorer og legg til en sammenligningstabell"
                  required
                  className="w-full h-9 px-2.5 rounded-[6px] bg-control border border-hairline text-[13px] text-primary"
                />
              </div>
              <div>
                <label
                  htmlFor="ai-snippet"
                  className="block text-[11.5px] font-medium text-secondary mb-1"
                >
                  Tekstsnutt / rånotat (valgfritt)
                </label>
                <textarea
                  id="ai-snippet"
                  rows={4}
                  value={aiSnippet}
                  onChange={(e) => setAiSnippet(e.target.value)}
                  placeholder="Lim inn utdrag fra rapport, artikkel eller egne stikkord..."
                  className="w-full px-2.5 py-2 rounded-[6px] bg-control border border-hairline text-[12.5px] text-primary resize-y"
                />
              </div>
              <div className="flex justify-end">
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  loading={aiLoading}
                  leftIcon={<Sparkles className="h-3.5 w-3.5" />}
                >
                  Generer forslag
                </Button>
              </div>
            </form>

            {aiError && (
              <div className="px-3 py-2 rounded-[6px] bg-negative-soft border border-negative/30 text-[12px] text-negative">
                {aiError}
              </div>
            )}

            {aiProposal && (
              <div className="space-y-3 pt-3 border-t border-divider">
                <div className="text-[12.5px] text-primary font-medium">
                  {aiProposal.summary}
                </div>
                <div className="max-h-[260px] overflow-y-auto rounded-[6px] bg-canvas border border-hairline p-2.5 font-mono text-[11.5px] space-y-0.5">
                  {aiProposal.diffLines.map((line, i) => (
                    <div
                      key={i}
                      className={
                        line.type === "added"
                          ? "bg-accent-soft text-accent-text px-1.5 rounded-[2px]"
                          : line.type === "removed"
                            ? "bg-negative-soft text-negative px-1.5 rounded-[2px] line-through"
                            : "text-secondary px-1.5"
                      }
                    >
                      {line.type === "added" ? "+ " : line.type === "removed" ? "- " : "  "}
                      {line.text || " "}
                    </div>
                  ))}
                </div>
                <div className="flex items-center justify-end gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setAiProposal(null)}
                  >
                    Avvis
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => {
                      setOrganicBody(aiProposal.proposedMarkdown);
                      setIsAiDrawerOpen(false);
                      setAiProposal(null);
                      toast.info(
                        "Forslag flettet inn i editoren",
                        "Klikk «Lagre tese» når du er fornøyd for å skrive til thesis.md."
                      );
                    }}
                  >
                    Godkjenn og flett inn
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>

      <TradeModal
        open={isTradeOpen}
        onClose={() => setIsTradeOpen(false)}
        defaultTicker={company.ticker}
        defaultCurrency={company.currency}
        defaultPrice={quote.price}
        lockTicker
        onSuccess={onRefresh}
      />
    </div>
  );
}
