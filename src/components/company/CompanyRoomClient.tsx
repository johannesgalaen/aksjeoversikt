"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { PageContainer, TopbarSlot } from "@/components/shell";
import {
  Badge,
  Button,
  Card,
  CardSkeleton,
  EmptyState,
  TabPills,
  formatCurrency,
  formatNumber,
  formatPercent,
} from "@/components/ui";
import type { PricePoint, TimeRange } from "@/components/charts";
import {
  formatTickerChip,
  getConvictionVariant,
  toApiHistoryRange,
} from "@/components/shared";
import { useAppState } from "@/contexts/AppStateContext";
import { CompanyOverviewTab } from "./CompanyOverviewTab";
import { CompanyThesisTab } from "./CompanyThesisTab";
import { CompanyValuationTab } from "./CompanyValuationTab";
import { CompanyQuartersTab } from "./CompanyQuartersTab";
import { CompanyNewsTab } from "./CompanyNewsTab";
import type {
  CompanyDetailResponse,
  CompanyQuartersFile,
  PriceHistoryResult,
  QuarterNote,
  ThesisDocument,
  ValuationComputation,
  ValuationConfig,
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
  const { dataVersion } = useAppState();

  const activeTab = parseTabParam(searchParams.get("tab"));

  const [data, setData] = useState<CompanyDetailResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  const [chartRange, setChartRange] = useState<TimeRange>("1Å");
  const [overrideHistory, setOverrideHistory] = useState<{
    range: TimeRange;
    points: PricePoint[];
  } | null>(null);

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

    return () => controller.abort();
  }, [ticker, dataVersion, refreshTick]);

  const handleRangeChange = useCallback(
    async (nextRange: TimeRange) => {
      setChartRange(nextRange);
      try {
        const apiRange = toApiHistoryRange(nextRange);
        const res = await fetch(
          `/api/market/history?ticker=${encodeURIComponent(ticker)}&range=${encodeURIComponent(
            apiRange
          )}`
        );
        if (!res.ok) return;
        const hist = (await res.json()) as PriceHistoryResult;
        setOverrideHistory({
          range: nextRange,
          points: hist.points.map((p) => ({ time: p.date, value: p.close })),
        });
      } catch {
        // Keep existing points on silent network failure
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
    (valuation: ValuationConfig, valuationSummary: ValuationComputation) => {
      setData((prev) => (prev ? { ...prev, valuation, valuationSummary } : prev));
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

  // Fiscal.ai-inspired contextual Topbar header
  const topbarNode = useMemo(() => {
    if (!data) return null;
    const { company, quote, thesis, valuation } = data;
    const price = quote.price ?? valuation.current_price_override ?? null;
    const changeAbs = quote.dailyChange;
    const changePct = quote.dailyChangePct;
    const isUp = (changePct ?? 0) >= 0;
    const monogram = company.ticker.split(".")[0].slice(0, 4);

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
            <Badge variant={getConvictionVariant(thesis.frontmatter.conviction)}>
              {thesis.frontmatter.conviction}
            </Badge>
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
                  isUp
                    ? "bg-accent-soft text-accent-text"
                    : "bg-negative-soft text-negative"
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
        {/* Horizontal matte pill tabs directly below topbar (exact fiscal.ai rhythm) */}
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

        {activeTab === "overview" && (
          <CompanyOverviewTab
            data={data}
            chartPoints={chartPoints}
            chartRange={chartRange}
            onChartRangeChange={handleRangeChange}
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
    </>
  );
}
