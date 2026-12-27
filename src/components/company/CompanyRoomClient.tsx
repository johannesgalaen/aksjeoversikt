"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, Pencil, Trash2 } from "lucide-react";
import { PageContainer, TopbarSlot } from "@/components/shell";
import {
  Badge,
  Button,
  Card,
  CardSkeleton,
  EmptyState,
  Modal,
  TabPills,
  formatCurrency,
  formatNumber,
  formatPercent,
} from "@/components/ui";
import type { PricePoint, TimeRange } from "@/components/charts";
import {
  formatTickerChip,
  toApiHistoryRange,
} from "@/components/shared";
import { useAppState } from "@/contexts/AppStateContext";
import { useToast } from "@/contexts/ToastContext";
import { CompanyOverviewTab } from "./CompanyOverviewTab";
import { CompanyThesisTab } from "./CompanyThesisTab";
import { CompanyValuationTab } from "./CompanyValuationTab";
import { CompanyQuartersTab } from "./CompanyQuartersTab";
import { CompanyNewsTab } from "./CompanyNewsTab";
import type {
  CompanyDetailResponse,
  CompanyDividendsConfig,
  CompanyQuartersFile,
  DividendStockSummary,
  MarketDataSource,
  PriceHistoryResult,
  QuarterNote,
  ThesisDocument,
  ValuationComputation,
  ValuationConfig,
  ValuationHistoryEntry,
} from "@/lib/types";

type CompanyTabId = "overview" | "thesis" | "valuation" | "quarters" | "news";

const VALID_TABS: readonly CompanyTabId[] = [
  "overview",
  "thesis",
  "valuation",
  "quarters",
  "news",
];

function parseTabParam(raw: string | null): CompanyTabId {
  if (raw && (VALID_TABS as readonly string[]).includes(raw)) {
    return raw as CompanyTabId;
  }
  return "overview";
}

export function CompanyRoomClient({ ticker }: { ticker: string }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { dataVersion, bumpDataVersion } = useAppState();
  const toast = useToast();

  const activeTab = parseTabParam(searchParams.get("tab"));

  const [data, setData] = useState<CompanyDetailResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  // Price history range state with AbortController + monotonic sequence guard
  const [chartRange, setChartRange] = useState<TimeRange>("1Å");
  const [isLoadingRange, setIsLoadingRange] = useState(false);
  const [overrideHistory, setOverrideHistory] = useState<{
    range: TimeRange;
    points: PricePoint[];
    source: MarketDataSource;
  } | null>(null);
  const rangeAbortRef = useRef<AbortController | null>(null);
  const rangeSeqRef = useRef(0);

  // Rename ticker modal state
  const [isRenameOpen, setIsRenameOpen] = useState(false);
  const [newTickerInput, setNewTickerInput] = useState("");
  const [renaming, setRenaming] = useState(false);
  const [renameError, setRenameError] = useState<string | null>(null);

  // Delete company modal state
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);
  const [deleteWithTransactions, setDeleteWithTransactions] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();

    fetch(`/api/companies/${encodeURIComponent(ticker)}?range=1Y`, {
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error ?? `Fant ikke selskap "${ticker}".`);
        }
        return res.json() as Promise<CompanyDetailResponse>;
      })
      .then((payload) => {
        setData(payload);
        setError(null);
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError(err instanceof Error ? err.message : "Nettverksfeil ved lasting av selskap.");
      });

    return () => {
      controller.abort();
      rangeAbortRef.current?.abort();
    };
  }, [ticker, dataVersion, refreshTick]);

  const handleRangeChange = useCallback(
    async (nextRange: TimeRange) => {
      rangeAbortRef.current?.abort();
      const controller = new AbortController();
      rangeAbortRef.current = controller;
      const reqSeq = ++rangeSeqRef.current;

      setChartRange(nextRange);
      setIsLoadingRange(true);
      try {
        const apiRange = toApiHistoryRange(nextRange);
        const res = await fetch(
          `/api/market/history?ticker=${encodeURIComponent(ticker)}&range=${encodeURIComponent(
            apiRange
          )}`,
          { signal: controller.signal }
        );
        if (!res.ok || reqSeq !== rangeSeqRef.current) return;
        const hist = (await res.json()) as PriceHistoryResult;
        if (reqSeq !== rangeSeqRef.current) return;
        setOverrideHistory({
          range: nextRange,
          points: hist.points.map((p) => ({ time: p.date, value: p.close })),
          source: hist.source,
        });
      } catch (err: unknown) {
        if (err instanceof DOMException && err.name === "AbortError") return;
      } finally {
        if (reqSeq === rangeSeqRef.current) {
          setIsLoadingRange(false);
        }
      }
    },
    [ticker]
  );

  const chartPoints: PricePoint[] = useMemo(() => {
    if (overrideHistory && overrideHistory.range === chartRange) {
      return overrideHistory.points;
    }
    if (!data) return [];
    return data.history.points.map((p) => ({ time: p.date, value: p.close }));
  }, [overrideHistory, chartRange, data]);

  const activeHistorySource: MarketDataSource | null = useMemo(() => {
    if (overrideHistory && overrideHistory.range === chartRange) {
      return overrideHistory.source;
    }
    return data?.history.source ?? null;
  }, [overrideHistory, chartRange, data]);

  const handleTabChange = (nextTab: string) => {
    const next = parseTabParam(nextTab);
    const params = new URLSearchParams(searchParams.toString());
    if (next === "overview") {
      params.delete("tab");
    } else {
      params.set("tab", next);
    }
    const qs = params.toString();
    router.replace(`/companies/${encodeURIComponent(ticker)}${qs ? `?${qs}` : ""}`, {
      scroll: false,
    });
  };

  const handleThesisUpdated = useCallback((nextThesis: ThesisDocument) => {
    setData((prev) =>
      prev
        ? {
            ...prev,
            company: { ...prev.company, status: nextThesis.frontmatter.status },
            thesis: nextThesis,
          }
        : prev
    );
  }, []);

  const handleValuationSaved = useCallback(
    (
      valuation: ValuationConfig,
      valuationSummary: ValuationComputation,
      valuationHistory?: ValuationHistoryEntry[],
      thesisUpdated?: boolean
    ) => {
      setData((prev) =>
        prev
          ? {
              ...prev,
              valuation,
              valuationSummary,
              valuationHistory: valuationHistory ?? prev.valuationHistory,
            }
          : prev
      );
      if (thesisUpdated) {
        setRefreshTick((n) => n + 1);
      }
    },
    []
  );

  const handleDividendsUpdated = useCallback(
    (dividendsConfig: CompanyDividendsConfig, dividendSummary: DividendStockSummary | null) => {
      setData((prev) =>
        prev
          ? {
              ...prev,
              dividendsConfig,
              dividendSummary: dividendSummary ?? prev.dividendSummary,
            }
          : prev
      );
    },
    []
  );

  const handleQuartersUpdated = useCallback(
    (config: CompanyQuartersFile, updatedNote?: QuarterNote | null) => {
      setData((prev) => {
        if (!prev) return prev;
        const nextNotes = { ...prev.quarters.notes };
        if (updatedNote) {
          nextNotes[updatedNote.frontmatter.period] = updatedNote;
        }
        return {
          ...prev,
          quarters: {
            config,
            notes: nextNotes,
          },
        };
      });
    },
    []
  );

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newTickerInput.trim().toUpperCase();
    if (!cleaned) {
      setRenameError("Skriv inn en gyldig ny ticker.");
      return;
    }
    if (cleaned === data?.company.ticker.toUpperCase()) {
      setRenameError("Ny ticker må være forskjellig fra dagens ticker.");
      return;
    }

    setRenaming(true);
    setRenameError(null);
    try {
      const res = await fetch(
        `/api/companies/${encodeURIComponent(data?.company.ticker ?? ticker)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ newTicker: cleaned }),
        }
      );

      const body = (await res.json().catch(() => ({}))) as {
        newTicker?: string;
        updatedTransactionsCount?: number;
        error?: string;
      };

      if (!res.ok || !body.newTicker) {
        setRenameError(body.error ?? "Kunne ikke endre ticker.");
        return;
      }

      toast.success(
        "Ticker oppdatert",
        `${ticker} → ${body.newTicker}${
          body.updatedTransactionsCount
            ? ` (${body.updatedTransactionsCount} transaksjoner oppdatert)`
            : ""
        }.`
      );
      setIsRenameOpen(false);
      bumpDataVersion();
      router.replace(`/companies/${encodeURIComponent(body.newTicker)}`);
    } catch {
      setRenameError("Nettverksfeil ved endring av ticker.");
    } finally {
      setRenaming(false);
    }
  };

  const handleDeleteSubmit = async () => {
    setDeleting(true);
    setDeleteError(null);
    try {
      const res = await fetch(
        `/api/companies/${encodeURIComponent(
          data?.company.ticker ?? ticker
        )}?deleteTransactions=${deleteWithTransactions ? "true" : "false"}`,
        { method: "DELETE" }
      );

      const body = (await res.json().catch(() => ({}))) as {
        deletedTicker?: string;
        deletedTransactionsCount?: number;
        error?: string;
      };

      if (!res.ok) {
        setDeleteError(body.error ?? "Kunne ikke slette selskap.");
        return;
      }

      toast.success(
        "Selskap slettet",
        `${body.deletedTicker ?? ticker} er fjernet${
          body.deletedTransactionsCount
            ? ` sammen med ${body.deletedTransactionsCount} transaksjoner`
            : ""
        }.`
      );
      setIsDeleteOpen(false);
      bumpDataVersion();
      router.push("/companies");
    } catch {
      setDeleteError("Nettverksfeil ved sletting av selskap.");
    } finally {
      setDeleting(false);
    }
  };

  // Fiscal.ai-inspired contextual Topbar header
  const topbarNode = useMemo(() => {
    if (!data) return null;
    const { company, quote, valuation } = data;
    const price = quote.price ?? valuation.current_price_override ?? null;
    const changeAbs = quote.dailyChange;
    const changePct = quote.dailyChangePct;
    const isUp = (changePct ?? 0) >= 0;
    const monogram = company.ticker.split(".")[0].slice(0, 4);
    const isFund = company.asset_type === "index_fund";

    return (
      <div className="flex items-center gap-3 min-w-0">
        <div className="h-8 w-10 rounded-[6px] bg-control border border-hairline flex items-center justify-center text-[11px] font-semibold tracking-tight text-primary shrink-0">
          {monogram}
        </div>

        <div className="min-w-0 leading-tight">
          <div className="flex items-center gap-2 min-w-0">
            <h1 className="text-[15px] font-semibold text-primary truncate tracking-[-0.015em]">
              {company.name}
            </h1>
            {isFund && <Badge variant="neutral">Indeksfond</Badge>}
          </div>
          <div className="text-[11px] text-muted tabular-nums-lining truncate">
            {formatTickerChip(company.ticker, company.exchange)} ·{" "}
            {company.status === "portfolio" ? "Portefølje" : "Watchlist"}
          </div>
        </div>

        {price !== null && (
          <div className="hidden md:flex items-center gap-2 pl-3 ml-1 border-l border-hairline tabular-nums-lining shrink-0">
            <span className="text-[16px] font-semibold text-primary tracking-[-0.015em]">
              {formatCurrency(price, company.currency, 2)}
            </span>
            {changePct !== null && (
              <span
                className={`inline-flex items-center px-1.5 py-0.5 rounded-[5px] text-[11.5px] font-medium ${
                  isUp ? "bg-accent-soft text-accent-text" : "bg-negative-soft text-negative"
                }`}
              >
                {changeAbs !== null
                  ? `${changeAbs >= 0 ? "+" : ""}${formatNumber(changeAbs, 2)} `
                  : ""}
                ({formatPercent(changePct, 1, true)})
              </span>
            )}
          </div>
        )}
      </div>
    );
  }, [data]);

  const unreviewedCount = useMemo(() => {
    if (!data) return 0;
    return data.quarters.config.quarters.filter((q) => !q.reviewed).length;
  }, [data]);

  if (error && !data) {
    return (
      <PageContainer>
        <Card>
          <EmptyState
            title={`Fant ikke ${ticker}`}
            description={error}
            action={
              <Link href="/companies">
                <Button variant="secondary" leftIcon={<ArrowLeft className="h-3.5 w-3.5" />}>
                  Tilbake til selskaper
                </Button>
              </Link>
            }
          />
        </Card>
      </PageContainer>
    );
  }

  if (!data) {
    return (
      <PageContainer>
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          <div className="xl:col-span-5 space-y-4">
            <CardSkeleton rows={6} />
            <CardSkeleton rows={6} />
          </div>
          <div className="xl:col-span-7">
            <CardSkeleton rows={10} />
          </div>
        </div>
      </PageContainer>
    );
  }

  return (
    <>
      <TopbarSlot>{topbarNode}</TopbarSlot>

      <PageContainer className="py-3 space-y-3">
        {/* Horizontal matte pill tabs + Rename Ticker & Delete Company actions */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <TabPills
            activeId={activeTab}
            onChange={handleTabChange}
            items={[
              { id: "overview", label: "Oversikt" },
              { id: "thesis", label: "Tese" },
              { id: "valuation", label: "Valuation" },
              {
                id: "quarters",
                label: "Kvartaler",
                count: unreviewedCount > 0 ? unreviewedCount : undefined,
              },
              {
                id: "news",
                label: "Nyheter",
                count: data.news.length > 0 ? data.news.length : undefined,
              },
            ]}
          />

          <div className="flex items-center gap-1.5 shrink-0">
            <Button
              size="xs"
              variant="secondary"
              data-testid="rename-ticker-btn"
              leftIcon={<Pencil className="h-3 w-3" />}
              onClick={() => {
                setNewTickerInput(data.company.ticker);
                setRenameError(null);
                setIsRenameOpen(true);
              }}
            >
              Endre ticker
            </Button>
            <Button
              size="xs"
              variant="ghost"
              data-testid="delete-company-btn"
              leftIcon={<Trash2 className="h-3 w-3 text-negative" />}
              onClick={() => {
                setDeleteWithTransactions(false);
                setDeleteError(null);
                setIsDeleteOpen(true);
              }}
              className="hover:text-negative"
            >
              Slett
            </Button>
          </div>
        </div>

        {activeTab === "overview" && (
          <CompanyOverviewTab
            data={data}
            chartPoints={chartPoints}
            chartRange={chartRange}
            onChartRangeChange={handleRangeChange}
            isChartLoading={isLoadingRange}
            isChartUnavailable={activeHistorySource === "unavailable"}
            onFixTicker={() => {
              setNewTickerInput(data.company.ticker);
              setRenameError(null);
              setIsRenameOpen(true);
            }}
            onDividendsUpdated={handleDividendsUpdated}
          />
        )}

        {activeTab === "thesis" && (
          <CompanyThesisTab
            data={data}
            onThesisUpdated={handleThesisUpdated}
            onRefresh={() => setRefreshTick((n) => n + 1)}
          />
        )}

        {activeTab === "valuation" && (
          <CompanyValuationTab
            key={data.company.ticker}
            data={data}
            onValuationSaved={handleValuationSaved}
          />
        )}

        {activeTab === "quarters" && (
          <CompanyQuartersTab
            data={data}
            onQuartersUpdated={handleQuartersUpdated}
          />
        )}

        {activeTab === "news" && <CompanyNewsTab data={data} />}
      </PageContainer>

      {/* Rename Ticker Modal */}
      <Modal
        open={isRenameOpen}
        onClose={() => setIsRenameOpen(false)}
        title={`Endre ticker — ${data.company.ticker}`}
        subtitle="Oppdaterer mappenavn, alle YAML/MD-filer og tilhørende rader i transactions.csv atomisk"
        size="sm"
      >
        {isRenameOpen && (
          <form onSubmit={handleRenameSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="rename-ticker-input"
                className="block text-[11.5px] font-medium text-secondary mb-1"
              >
                Ny Yahoo-ticker (f.eks. BTI, CSU.TO, EQNR.OL, 0P0001K6NJ.IR)
              </label>
              <input
                id="rename-ticker-input"
                data-testid="rename-ticker-input"
                type="text"
                value={newTickerInput}
                onChange={(e) => setNewTickerInput(e.target.value.toUpperCase())}
                required
                autoFocus
                className="w-full h-9 px-2.5 rounded-[6px] bg-control border border-hairline text-[13px] font-medium uppercase text-primary focus:outline-none focus:border-accent"
              />
              <p className="text-[11.5px] text-muted mt-1.5">
                Dersom selskapet har ufullstendige metadata forsøker appen automatisk å hente børs, sektor og valuta for den nye tickeren.
              </p>
            </div>

            {renameError && (
              <div className="px-3 py-2 rounded-[6px] bg-negative-soft border border-negative/30 text-[12px] text-negative">
                {renameError}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-divider">
              <Button type="button" variant="secondary" onClick={() => setIsRenameOpen(false)}>
                Avbryt
              </Button>
              <Button
                type="submit"
                variant="primary"
                data-testid="confirm-rename-ticker-btn"
                loading={renaming}
              >
                Lagre ny ticker
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Delete Company Confirmation Modal */}
      <Modal
        open={isDeleteOpen}
        onClose={() => setIsDeleteOpen(false)}
        title={`Slett ${data.company.name} (${data.company.ticker})?`}
        subtitle="Fjerner hele selskapsmappen (company.yaml, thesis.md, valuation.yaml, quarters/)"
        size="sm"
      >
        {isDeleteOpen && (
          <div className="space-y-4">
            <p className="text-[12.5px] text-secondary leading-relaxed">
              Dette fjerner mappen{" "}
              <code className="font-mono text-[11.5px] text-primary">
                companies/{data.company.ticker}/
              </code>{" "}
              permanent fra porteføljedataene.
            </p>

            <label className="flex items-start gap-2.5 p-2.5 rounded-[6px] bg-canvas border border-hairline text-[12.5px] text-primary cursor-pointer select-none">
              <input
                type="checkbox"
                data-testid="delete-transactions-checkbox"
                checked={deleteWithTransactions}
                onChange={(e) => setDeleteWithTransactions(e.target.checked)}
                className="mt-0.5 rounded accent-accent"
              />
              <span>
                Slett også tilhørende transaksjoner fra{" "}
                <span className="font-mono text-[11.5px]">transactions.csv</span> (
                {data.transactions.length} stk)
              </span>
            </label>

            {deleteError && (
              <div className="px-3 py-2 rounded-[6px] bg-negative-soft border border-negative/30 text-[12px] text-negative">
                {deleteError}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-divider">
              <Button type="button" variant="secondary" onClick={() => setIsDeleteOpen(false)}>
                Avbryt
              </Button>
              <Button
                type="button"
                variant="danger"
                data-testid="confirm-delete-company-btn"
                loading={deleting}
                onClick={handleDeleteSubmit}
              >
                Slett permanent
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}
