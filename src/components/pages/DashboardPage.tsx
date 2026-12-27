"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, ChevronRight, Clock, RefreshCw } from "lucide-react";
import { PageContainer } from "@/components/shell";
import {
  Badge,
  Button,
  Card,
  CardSkeleton,
  DataTable,
  EmptyState,
  PrivacyValue,
  Skeleton,
  TabPills,
  TableSkeleton,
  formatCurrency,
  formatNOK,
  formatNumber,
  formatPercent,
  type DataTableColumn,
} from "@/components/ui";
import {
  AllocationBarChart,
  ComparisonLineChart,
  PortfolioAllocationDonut,
  type BenchmarkSeriesInput,
  type PortfolioDonutItem,
  type PricePoint,
  type TimeRange,
} from "@/components/charts";
import {
  cagrToneClass,
  formatShortDate,
  formatSignedNOK,
  signedToneClass,
  toApiHistoryRange,
} from "@/components/shared";
import { useAppState } from "@/contexts/AppStateContext";
import type {
  FollowUpItem,
  PerformanceSeriesMode,
  PortfolioHolding,
  PortfolioResponse,
} from "@/lib/types";

type ExposureTab = "sector" | "currency" | "country" | "account";

function FollowUpDot({ severity }: { severity: FollowUpItem["severity"] }) {
  const cls =
    severity === "high"
      ? "bg-accent"
      : severity === "medium"
        ? "bg-warning"
        : "bg-muted";
  return <span className={`inline-block h-1.5 w-1.5 rounded-full shrink-0 mt-1.5 ${cls}`} />;
}

export function DashboardPage() {
  const router = useRouter();
  const { includeSavings, toggleIncludeSavings, dataVersion, setDataSourceInfo } = useAppState();

  const [range, setRange] = useState<TimeRange>("1Å");
  const [performanceMode, setPerformanceMode] = useState<PerformanceSeriesMode>("actual_twr");
  const [exposureTab, setExposureTab] = useState<ExposureTab>("sector");
  const [data, setData] = useState<PortfolioResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const apiRange = toApiHistoryRange(range);

    fetch(
      `/api/portfolio?range=${encodeURIComponent(apiRange)}&mode=${encodeURIComponent(
        performanceMode
      )}`,
      { signal: controller.signal }
    )
      .then(async (res) => {
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error ?? "Kunne ikke laste porteføljedata.");
        }
        return res.json() as Promise<PortfolioResponse>;
      })
      .then((payload) => {
        setData(payload);
        setError(null);
        setDataSourceInfo({
          isDemo: payload.dataSource.isDemo,
          source: payload.dataSource.source,
        });
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError(err instanceof Error ? err.message : "Nettverksfeil ved lasting av portefølje.");
      });

    return () => controller.abort();
  }, [range, performanceMode, dataVersion, reloadTick, setDataSourceInfo]);

  const primarySeries: PricePoint[] = useMemo(() => {
    if (!data) return [];
    const pts = data.performanceSeries.points;
    if (pts.length === 0) return [];

    if (!includeSavings) {
      // Reconstruct deposit/withdrawal-neutral equity TWR curve anchored to current equity value
      const last = pts[pts.length - 1];
      const endVal = last.portfolioValueNok || data.summary.equityValueNok;
      const endFactor = 1 + last.portfolioReturnPct / 100;
      if (data.performanceSeries.mode === "actual_twr" && endFactor > 0) {
        return pts.map((pt) => {
          const factor = 1 + pt.portfolioReturnPct / 100;
          return { time: pt.date, value: Number((endVal * (factor / endFactor)).toFixed(2)) };
        });
      }
      return pts.map((pt) => ({
        time: pt.date,
        value: pt.portfolioValueNok,
      }));
    }

    // Reconstruct deposit/withdrawal-neutral TWR value curve anchored to current total wealth
    const last = pts[pts.length - 1];
    const endWealth =
      last.totalPortfolioValueNok ?? data.summary.totalWealthWithSavingsNok;
    const endFactor = 1 + (last.totalPortfolioReturnPct ?? last.portfolioReturnPct) / 100;

    return pts.map((pt) => {
      const factor = 1 + (pt.totalPortfolioReturnPct ?? pt.portfolioReturnPct) / 100;
      const value = endFactor > 0 ? endWealth * (factor / endFactor) : endWealth;
      return { time: pt.date, value: Number(value.toFixed(2)) };
    });
  }, [data, includeSavings]);

  const benchmarks: BenchmarkSeriesInput[] = useMemo(() => {
    if (!data) return [];
    const pts = data.performanceSeries.points;
    const equityOnly: PricePoint[] = [];
    const osebx: PricePoint[] = [];
    const sp500: PricePoint[] = [];

    for (const pt of pts) {
      if (includeSavings && Number.isFinite(pt.portfolioReturnPct)) {
        equityOnly.push({ time: pt.date, value: 100 * (1 + pt.portfolioReturnPct / 100) });
      }
      if (pt.osebxReturnPct !== null && Number.isFinite(pt.osebxReturnPct)) {
        osebx.push({ time: pt.date, value: 100 * (1 + pt.osebxReturnPct / 100) });
      }
      if (pt.sp500ReturnPct !== null && Number.isFinite(pt.sp500ReturnPct)) {
        sp500.push({ time: pt.date, value: 100 * (1 + pt.sp500ReturnPct / 100) });
      }
    }

    const list: BenchmarkSeriesInput[] = [];
    if (includeSavings && equityOnly.length >= 2) {
      list.push({ id: "equities", label: "Kun aksjer", data: equityOnly, defaultVisible: true });
    }
    if (osebx.length >= 2) {
      list.push({ id: "osebx", label: "OSEBX", data: osebx, defaultVisible: true });
    }
    if (sp500.length >= 2) {
      list.push({ id: "sp500", label: "S&P 500", data: sp500, defaultVisible: true });
    }
    return list;
  }, [data, includeSavings]);

  const activeExposureSlices = useMemo(() => {
    if (!data) return [];
    return data.exposures[exposureTab];
  }, [data, exposureTab]);

  const donutItems: PortfolioDonutItem[] = useMemo(() => {
    if (!data) return [];
    const holdingItems: PortfolioDonutItem[] = data.holdings.map((h) => ({
      id: h.ticker,
      label: h.ticker,
      sublabel: h.name,
      category: h.asset_type === "index_fund" ? "indexFunds" : "stocks",
      valueNok: h.marketValueNok,
    }));
    const savingsItems: PortfolioDonutItem[] = data.accounts
      .filter((acc) => acc.category === "savings")
      .map((acc) => ({
        id: acc.id,
        label: acc.name,
        sublabel: acc.provider,
        category: acc.type.toUpperCase() === "BSU" ? "bsu" : "highYield",
        valueNok: acc.cashNok,
      }));
    return [...holdingItems, ...savingsItems];
  }, [data]);

  const holdingColumns: DataTableColumn<PortfolioHolding>[] = useMemo(
    () => [
      {
        key: "ticker",
        header: "Selskap",
        sortable: true,
        sortValue: (h) => h.ticker,
        render: (h) => (
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="font-semibold text-primary leading-tight">{h.ticker}</span>
              {h.asset_type === "index_fund" && (
                <Badge variant="neutral">Fond</Badge>
              )}
            </div>
            <div className="text-[11.5px] text-secondary truncate max-w-[180px] leading-tight mt-0.5">
              {h.name}
            </div>
          </div>
        ),
      },
      {
        key: "shares",
        header: "Antall",
        align: "right",
        sortable: true,
        sortValue: (h) => h.shares,
        render: (h) => (
          <PrivacyValue>
            {formatNumber(h.shares, h.shares % 1 === 0 ? 0 : 2)}
          </PrivacyValue>
        ),
      },
      {
        key: "price",
        header: "Kurs / Dag",
        align: "right",
        sortable: true,
        sortValue: (h) => h.dailyChangePct,
        render: (h) => (
          <div>
            <div className="text-primary font-medium">
              {h.currentPrice !== null ? formatCurrency(h.currentPrice, h.currency, 2) : "–"}
            </div>
            <div className={`text-[11px] ${signedToneClass(h.dailyChangePct)}`}>
              {h.dailyChangePct !== null ? formatPercent(h.dailyChangePct, 1, true) : "–"}
            </div>
          </div>
        ),
      },
      {
        key: "marketValueNok",
        header: "Verdi (NOK)",
        align: "right",
        sortable: true,
        sortValue: (h) => h.marketValueNok,
        render: (h) => (
          <PrivacyValue className="font-medium text-primary">
            {formatNOK(h.marketValueNok, 0)}
          </PrivacyValue>
        ),
      },
      {
        key: "weightPct",
        header: "Vekt",
        align: "right",
        sortable: true,
        sortValue: (h) => h.weightPct,
        render: (h) => (
          <span className="font-medium text-primary">{formatPercent(h.weightPct, 1)}</span>
        ),
      },
      {
        key: "gavLocal",
        header: "GAV",
        align: "right",
        sortable: true,
        sortValue: (h) => h.gavLocal,
        render: (h) => (
          <span className="text-secondary">{formatCurrency(h.gavLocal, h.currency, 2)}</span>
        ),
      },
      {
        key: "unrealizedGainPct",
        header: "Urealisert",
        align: "right",
        sortable: true,
        sortValue: (h) => h.unrealizedGainPct,
        render: (h) => (
          <div
            title={
              h.currency !== "NOK"
                ? `Kurs: ${formatSignedNOK(h.unrealizedPriceGainNok, 0)} · Valuta: ${formatSignedNOK(
                    h.unrealizedFxGainNok,
                    0
                  )}`
                : undefined
            }
          >
            <div className={`font-medium ${signedToneClass(h.unrealizedGainPct)}`}>
              {formatPercent(h.unrealizedGainPct, 1, true)}
            </div>
            <div className="text-[11px] text-secondary">
              <PrivacyValue>{formatSignedNOK(h.unrealizedGainNok, 0)}</PrivacyValue>
            </div>
          </div>
        ),
      },
      {
        key: "weightedCagrPct",
        header: "Vektet CAGR",
        align: "right",
        sortable: true,
        sortValue: (h) =>
          h.isEvaluated && h.asset_type !== "index_fund" ? h.weightedCagrPct : null,
        render: (h) =>
          h.isEvaluated && h.asset_type !== "index_fund" && h.weightedCagrPct !== null ? (
            <span className={`font-semibold ${cagrToneClass(h.weightedCagrPct)}`}>
              {formatPercent(h.weightedCagrPct, 1, true)}
            </span>
          ) : (
            <span className="text-muted">–</span>
          ),
      },
      {
        key: "marginOfSafetyPct",
        header: "Sikkerhetsm.",
        align: "right",
        sortable: true,
        sortValue: (h) =>
          h.isEvaluated && h.asset_type !== "index_fund" ? h.marginOfSafetyPct : null,
        render: (h) =>
          h.isEvaluated && h.asset_type !== "index_fund" && h.marginOfSafetyPct !== null ? (
            <span className={signedToneClass(h.marginOfSafetyPct)}>
              {formatPercent(h.marginOfSafetyPct, 1)}
            </span>
          ) : (
            <span className="text-muted">–</span>
          ),
      },
    ],
    []
  );

  if (error && !data) {
    return (
      <PageContainer>
        <Card>
          <EmptyState
            title="Kunne ikke laste porteføljen"
            description={error}
            action={
              <Button
                variant="secondary"
                leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
                onClick={() => setReloadTick((n) => n + 1)}
              >
                Prøv igjen
              </Button>
            }
          />
        </Card>
      </PageContainer>
    );
  }

  if (!data) {
    return (
      <PageContainer>
        <div className="bg-surface border border-hairline rounded-[8px] p-4 grid grid-cols-2 lg:grid-cols-5 gap-4">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="space-y-2">
              <Skeleton className="h-3 w-24" />
              <Skeleton className="h-6 w-32" />
              <Skeleton className="h-3 w-20" />
            </div>
          ))}
        </div>
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          <div className="xl:col-span-8">
            <CardSkeleton rows={8} />
          </div>
          <div className="xl:col-span-4 space-y-4">
            <CardSkeleton rows={5} />
            <CardSkeleton rows={4} />
          </div>
        </div>
        <TableSkeleton rows={5} cols={8} />
      </PageContainer>
    );
  }

  const { summary, savingsSummary, holdings, followUps, performanceSeries } = data;
  const displayedWealth = includeSavings
    ? summary.totalWealthWithSavingsNok
    : summary.totalInvestmentValueNok;
  const displayedDailyPct = includeSavings
    ? savingsSummary.totalWithSavingsDailyChangePct
    : summary.dailyChangePct;
  const displayedDailyNok = includeSavings
    ? savingsSummary.totalWithSavingsDailyChangeNok
    : summary.dailyChangeNok;
  const displayedReturnPct = includeSavings
    ? savingsSummary.totalWithSavingsReturnPct
    : summary.totalReturnPct;
  const displayedReturnNok = includeSavings
    ? savingsSummary.totalWithSavingsReturnNok
    : summary.totalReturnNok;
  const cashShareOfInvestment =
    summary.totalInvestmentValueNok > 0
      ? (summary.investmentCashNok / summary.totalInvestmentValueNok) * 100
      : 0;
  const hasNonZeroFxGain = Math.abs(summary.totalUnrealizedFxGainNok) >= 1;
  const hasNonZeroDailyFx = Math.abs(summary.dailyFxEffectNok) >= 1;
  const showInsufficientActualTwr =
    performanceMode === "actual_twr" && !performanceSeries.hasSufficientHistory;

  return (
    <PageContainer className="py-3 space-y-3">
      {/* SONE 1 — Flat 5-cell KPI Strip */}
      <section
        aria-label="Portefølje-nøkkeltall"
        className="bg-surface border border-hairline rounded-[8px] grid grid-cols-2 lg:grid-cols-5 divide-y lg:divide-y-0 lg:divide-x divide-divider"
      >
        {/* 1. Total formue + BSU/høyrente toggle */}
        <div className="px-4 py-2.5 flex flex-col justify-between gap-0.5 col-span-2 lg:col-span-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11.5px] font-medium text-secondary">Total formue</span>
            <button
              type="button"
              role="switch"
              aria-checked={includeSavings}
              data-testid="savings-toggle"
              onClick={toggleIncludeSavings}
              title="Inkluder eller ekskluder BSU & høyrentekonto i total formue og TWR. Påvirker aldri aksjevekter."
              className={`inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded-[5px] border text-[10.5px] font-medium transition-colors cursor-pointer select-none ${
                includeSavings
                  ? "bg-accent-soft border-accent/30 text-accent-text"
                  : "bg-control border-hairline text-muted hover:text-secondary"
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  includeSavings ? "bg-accent" : "bg-muted"
                }`}
              />
              <span>Inkl. BSU &amp; høyrente</span>
            </button>
          </div>
          <div
            data-testid="kpi-total-wealth"
            className="text-[20px] font-semibold text-primary tracking-[-0.02em] tabular-nums-lining leading-tight"
          >
            <PrivacyValue>{formatNOK(displayedWealth, 0)}</PrivacyValue>
          </div>
          <div className="text-[11.5px] text-muted tabular-nums-lining">
            {includeSavings ? (
              <>
                Herav BSU/høyrente:{" "}
                <PrivacyValue className="text-secondary">
                  {formatNOK(summary.savingsCashNok, 0)}
                </PrivacyValue>
              </>
            ) : (
              "Ekskl. BSU & høyrentekonto"
            )}
          </div>
        </div>

        {/* 2. Aksjer & fond */}
        <div className="px-4 py-2.5 flex flex-col justify-between gap-0.5">
          <span className="text-[11.5px] font-medium text-secondary">
            {summary.indexFundsValueNok > 0 ? "Aksjer & fond" : "Aksjeverdi"}
          </span>
          <div
            data-testid="kpi-equity-value"
            className="text-[20px] font-semibold text-primary tracking-[-0.02em] tabular-nums-lining leading-tight"
          >
            <PrivacyValue>{formatNOK(summary.equityValueNok, 0)}</PrivacyValue>
          </div>
          <div className="text-[11.5px] text-muted tabular-nums-lining">
            {summary.positionsCount} posisjoner · {summary.watchlistCount} watchlist
          </div>
        </div>

        {/* 3. Daglig endring (inkl. FX-effekt mot NOK) */}
        <div className="px-4 py-2.5 flex flex-col justify-between gap-0.5">
          <span className="text-[11.5px] font-medium text-secondary">Daglig endring</span>
          <div
            data-testid="kpi-daily-change"
            className={`text-[20px] font-semibold tracking-[-0.02em] tabular-nums-lining leading-tight ${signedToneClass(
              displayedDailyPct
            )}`}
          >
            <PrivacyValue alwaysVisible>{formatPercent(displayedDailyPct, 2, true)}</PrivacyValue>
          </div>
          <div className="text-[11px] text-secondary tabular-nums-lining truncate">
            <PrivacyValue>{formatSignedNOK(displayedDailyNok, 0)}</PrivacyValue>
            {hasNonZeroDailyFx && (
              <span className="text-muted">
                {" "}
                · FX <PrivacyValue>{formatSignedNOK(summary.dailyFxEffectNok, 0)}</PrivacyValue>
              </span>
            )}
          </div>
        </div>

        {/* 4. Total avkastning + Kurs / Valuta FX decomposition */}
        <div className="px-4 py-2.5 flex flex-col justify-between gap-0.5">
          <span className="text-[11.5px] font-medium text-secondary">Total avkastning</span>
          <div
            data-testid="kpi-total-return"
            className={`text-[20px] font-semibold tracking-[-0.02em] tabular-nums-lining leading-tight ${signedToneClass(
              displayedReturnPct
            )}`}
          >
            <PrivacyValue alwaysVisible>{formatPercent(displayedReturnPct, 1, true)}</PrivacyValue>
          </div>
          <div
            data-testid="kpi-fx-decomposition"
            className="text-[11px] text-secondary tabular-nums-lining truncate"
          >
            {hasNonZeroFxGain ? (
              <>
                Kurs{" "}
                <PrivacyValue>{formatSignedNOK(summary.totalUnrealizedPriceGainNok, 0)}</PrivacyValue>
                <span className="text-muted"> · </span>
                Valuta{" "}
                <PrivacyValue>{formatSignedNOK(summary.totalUnrealizedFxGainNok, 0)}</PrivacyValue>
              </>
            ) : (
              <>
                <PrivacyValue>{formatSignedNOK(displayedReturnNok, 0)}</PrivacyValue>
                <span className="text-muted">
                  {includeSavings ? " · inkl. BSU/rente" : " · kun aksjer"}
                </span>
              </>
            )}
          </div>
        </div>

        {/* 5. Investeringskontanter */}
        <div className="px-4 py-2.5 flex flex-col justify-between gap-0.5">
          <span className="text-[11.5px] font-medium text-secondary">Investeringskontanter</span>
          <div className="text-[20px] font-semibold text-primary tracking-[-0.02em] tabular-nums-lining leading-tight">
            <PrivacyValue>{formatNOK(summary.investmentCashNok, 0)}</PrivacyValue>
          </div>
          <div className="text-[11.5px] text-muted tabular-nums-lining">
            {formatPercent(cashShareOfInvestment, 1)} av investeringskontoer
          </div>
        </div>
      </section>

      {/* SONE 2 — Performance Chart (Faktisk TWR vs Backtest) + Oppfølging */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3 items-stretch">
        <div className="xl:col-span-8 min-w-0 flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <TabPills
              size="sm"
              activeId={performanceMode}
              onChange={(id) => setPerformanceMode(id as PerformanceSeriesMode)}
              items={[
                { id: "actual_twr", label: "Faktisk TWR" },
                { id: "backtest", label: "Backtest (dagens beholdning)" },
              ]}
            />
            {performanceSeries.trackingStartDate && (
              <span className="text-[11.5px] text-muted tabular-nums-lining">
                {performanceMode === "actual_twr"
                  ? `Faktisk sporing fra ${formatShortDate(performanceSeries.trackingStartDate)}`
                  : "Simulert bakover med dagens beholdning og historisk FX"}
              </span>
            )}
          </div>

          {showInsufficientActualTwr ? (
            <div
              data-testid="actual-twr-insufficient"
              className="bg-surface border border-hairline rounded-[8px] px-6 py-10 flex flex-col items-center justify-center text-center min-h-[340px]"
            >
              <div className="h-9 w-9 rounded-[8px] bg-control border border-hairline flex items-center justify-center text-secondary mb-3">
                <Clock className="h-4 w-4" strokeWidth={1.7} />
              </div>
              <h3 className="text-[14px] font-semibold text-primary">
                Sporing startet{" "}
                {performanceSeries.trackingStartDate
                  ? formatShortDate(performanceSeries.trackingStartDate)
                  : "i dag"}
              </h3>
              <p className="text-[12.5px] text-secondary mt-1.5 max-w-md leading-relaxed">
                Faktisk TWR bygges opp fra første handelsdag slik at innskudd og åpningsbalanse aldri forvrenger historikken. Bytt til Backtest for å se dagens beholdning bakover i tid.
              </p>
              <div className="mt-4">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setPerformanceMode("backtest")}
                >
                  Bytt til Backtest (dagens beholdning)
                </Button>
              </div>
            </div>
          ) : (
            <ComparisonLineChart
              key={`${performanceMode}-${includeSavings ? "total-twr" : "equities-only"}`}
              primaryLabel={
                includeSavings
                  ? performanceMode === "actual_twr"
                    ? "Total (Faktisk TWR)"
                    : "Total (Backtest)"
                  : performanceMode === "actual_twr"
                    ? "Aksjer (Faktisk TWR)"
                    : "Aksjer (Backtest)"
              }
              primaryData={primarySeries}
              benchmarks={benchmarks}
              range={range}
              onRangeChange={setRange}
              height={255}
              maskPrimaryValue
            />
          )}
        </div>

        {/* Right: Oppfølging */}
        <div className="xl:col-span-4 min-w-0 flex flex-col">
          <Card
            title="Oppfølging"
            subtitle="Uleste rapporter, triggere og sparekonto-helsesjekk"
            action={
              <Badge variant={followUps.length > 0 ? "warning" : "neutral"}>
                {followUps.length}
              </Badge>
            }
            className="flex-1"
            noPadding
          >
            {followUps.length === 0 ? (
              <div className="px-4 py-10 text-center text-[12.5px] text-secondary">
                Ingen åpne oppfølgingspunkter akkurat nå.
              </div>
            ) : (
              <ul className="divide-y divide-divider max-h-[345px] overflow-y-auto">
                {followUps.slice(0, 8).map((item) => (
                  <li key={item.id}>
                    <Link
                      href={item.href}
                      className="flex items-start justify-between gap-3 px-4 py-2.5 hover:bg-hover transition-colors group"
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <FollowUpDot severity={item.severity} />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 text-[12.5px] leading-snug">
                            <span className="font-semibold text-primary">{item.ticker}</span>
                            <span className="text-muted">·</span>
                            <span className="text-primary truncate">{item.title}</span>
                          </div>
                          <p className="text-[11.5px] text-secondary truncate mt-0.5">
                            {item.description}
                          </p>
                        </div>
                      </div>
                      <ChevronRight
                        className="h-3.5 w-3.5 text-muted group-hover:text-primary shrink-0 mt-1"
                        strokeWidth={1.7}
                      />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>

      {/* SONE 3 — Porteføljefordeling (per-posisjon Donut m/ 4 avkryssingsbokser) + Eksponering */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3 items-start">
        <Card
          title="Porteføljefordeling"
          subtitle="Hver enkelt posisjon vises som eget kakestykke — filtrer etter aktivaklasse"
          className="xl:col-span-7 min-w-0"
        >
          <PortfolioAllocationDonut
            items={donutItems}
            investmentCashNok={summary.investmentCashNok}
          />
        </Card>

        <Card
          title="Eksponering"
          subtitle="Kun aksjer & investeringskontoer"
          action={
            <TabPills
              size="sm"
              activeId={exposureTab}
              onChange={(id) => setExposureTab(id as ExposureTab)}
              items={[
                { id: "sector", label: "Sektor" },
                { id: "currency", label: "Valuta" },
                { id: "country", label: "Geografi" },
                { id: "account", label: "Konto" },
              ]}
            />
          }
          className="xl:col-span-5 min-w-0"
        >
          <AllocationBarChart data={activeExposureSlices} maxItems={8} />
        </Card>
      </div>

      {/* SONE 4 — Beholdningstabell */}
      <Card
        title="Beholdning"
        subtitle="Vekter beregnes kun av aksjer og fond (ekskl. BSU & høyrente) · Vektet CAGR vises kun for vurderte enkeltaksjer"
        action={
          <Link
            href="/companies"
            className="inline-flex items-center gap-1 text-[12px] font-medium text-secondary hover:text-primary transition-colors"
          >
            <span>Alle selskaper &amp; watchlist</span>
            <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.7} />
          </Link>
        }
        noPadding
      >
        <DataTable
          data={holdings}
          columns={holdingColumns}
          rowKey={(h) => h.ticker}
          defaultSortKey="marketValueNok"
          defaultSortDirection="desc"
          compact
          onRowClick={(h) => router.push(`/companies/${encodeURIComponent(h.ticker)}`)}
          emptyMessage="Ingen aksje- eller fondsbeholdninger registrert ennå. Registrer en åpningsbalanse eller importer fra Nordnet under Kontoer."
        />
      </Card>
    </PageContainer>
  );
}
