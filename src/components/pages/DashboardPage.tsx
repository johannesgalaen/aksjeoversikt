"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, ChevronRight, RefreshCw } from "lucide-react";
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
  type BenchmarkSeriesInput,
  type PricePoint,
  type TimeRange,
} from "@/components/charts";
import {
  cagrToneClass,
  formatSignedNOK,
  getConvictionVariant,
  signedToneClass,
  toApiHistoryRange,
} from "@/components/shared";
import { useAppState } from "@/contexts/AppStateContext";
import type { FollowUpItem, PortfolioHolding, PortfolioResponse } from "@/lib/types";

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
  const [exposureTab, setExposureTab] = useState<ExposureTab>("sector");
  const [data, setData] = useState<PortfolioResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const apiRange = toApiHistoryRange(range);

    fetch(`/api/portfolio?range=${encodeURIComponent(apiRange)}`, {
      signal: controller.signal,
    })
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
  }, [range, dataVersion, reloadTick, setDataSourceInfo]);

  const primarySeries: PricePoint[] = useMemo(() => {
    if (!data) return [];
    return data.performanceSeries.points.map((pt) => ({
      time: pt.date,
      value: pt.portfolioValueNok,
    }));
  }, [data]);

  // Convert percentage-return benchmarks to a base-100 index so ComparisonLineChart
  // accurately computes cumulative % returns across any window without zero-division.
  const benchmarks: BenchmarkSeriesInput[] = useMemo(() => {
    if (!data) return [];
    const pts = data.performanceSeries.points;
    const osebx: PricePoint[] = [];
    const sp500: PricePoint[] = [];

    for (const pt of pts) {
      if (pt.osebxReturnPct !== null && Number.isFinite(pt.osebxReturnPct)) {
        osebx.push({ time: pt.date, value: 100 * (1 + pt.osebxReturnPct / 100) });
      }
      if (pt.sp500ReturnPct !== null && Number.isFinite(pt.sp500ReturnPct)) {
        sp500.push({ time: pt.date, value: 100 * (1 + pt.sp500ReturnPct / 100) });
      }
    }

    const list: BenchmarkSeriesInput[] = [];
    if (osebx.length >= 2) {
      list.push({ id: "osebx", label: "OSEBX", data: osebx, defaultVisible: true });
    }
    if (sp500.length >= 2) {
      list.push({ id: "sp500", label: "S&P 500", data: sp500, defaultVisible: true });
    }
    return list;
  }, [data]);

  const activeExposureSlices = useMemo(() => {
    if (!data) return [];
    return data.exposures[exposureTab];
  }, [data, exposureTab]);

  const holdingColumns: DataTableColumn<PortfolioHolding>[] = useMemo(
    () => [
      {
        key: "ticker",
        header: "Selskap",
        sortable: true,
        sortValue: (h) => h.ticker,
        render: (h) => (
          <div className="min-w-0">
            <div className="font-semibold text-primary leading-tight">{h.ticker}</div>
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
        header: "Vekt / Mål",
        align: "right",
        sortable: true,
        sortValue: (h) => h.weightPct,
        render: (h) => (
          <div className="inline-flex items-baseline gap-1">
            <span className="font-medium text-primary">{formatPercent(h.weightPct, 1)}</span>
            <span className="text-[11px] text-muted">/ {formatPercent(h.targetWeightPct, 0)}</span>
          </div>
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
          <div>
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
        sortValue: (h) => h.weightedCagrPct,
        render: (h) => (
          <span className={`font-semibold ${cagrToneClass(h.weightedCagrPct)}`}>
            {h.weightedCagrPct !== null ? formatPercent(h.weightedCagrPct, 1, true) : "–"}
          </span>
        ),
      },
      {
        key: "marginOfSafetyPct",
        header: "Sikkerhetsm.",
        align: "right",
        sortable: true,
        sortValue: (h) => h.marginOfSafetyPct,
        render: (h) => (
          <span className={signedToneClass(h.marginOfSafetyPct)}>
            {h.marginOfSafetyPct !== null ? formatPercent(h.marginOfSafetyPct, 1) : "–"}
          </span>
        ),
      },
      {
        key: "conviction",
        header: "Conviction",
        align: "center",
        sortable: true,
        sortValue: (h) => (h.conviction === "Høy" ? 3 : h.conviction === "Middels" ? 2 : 1),
        render: (h) => <Badge variant={getConvictionVariant(h.conviction)}>{h.conviction}</Badge>,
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

  const { summary, holdings, followUps } = data;
  const displayedWealth = includeSavings
    ? summary.totalWealthWithSavingsNok
    : summary.totalInvestmentValueNok;
  const cashShareOfInvestment =
    summary.totalInvestmentValueNok > 0
      ? (summary.investmentCashNok / summary.totalInvestmentValueNok) * 100
      : 0;

  return (
    <PageContainer className="py-3 space-y-3">
      {/* SONE 1 — Flat 5-cell KPI Strip (zero card-in-card nesting) */}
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
              title="Inkluder eller ekskluder BSU & høyrentekonto i total formue. Påvirker aldri aksjevekter eller aksjeavkastning."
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

        {/* 2. Aksjeverdi */}
        <div className="px-4 py-2.5 flex flex-col justify-between gap-0.5">
          <span className="text-[11.5px] font-medium text-secondary">Aksjeverdi</span>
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

        {/* 3. Daglig endring */}
        <div className="px-4 py-2.5 flex flex-col justify-between gap-0.5">
          <span className="text-[11.5px] font-medium text-secondary">Daglig endring</span>
          <div
            className={`text-[20px] font-semibold tracking-[-0.02em] tabular-nums-lining leading-tight ${signedToneClass(
              summary.dailyChangePct
            )}`}
          >
            <PrivacyValue alwaysVisible>{formatPercent(summary.dailyChangePct, 2, true)}</PrivacyValue>
          </div>
          <div className="text-[11.5px] text-secondary tabular-nums-lining">
            <PrivacyValue>{formatSignedNOK(summary.dailyChangeNok, 0)}</PrivacyValue>
          </div>
        </div>

        {/* 4. Total avkastning (aksjer) */}
        <div className="px-4 py-2.5 flex flex-col justify-between gap-0.5">
          <span className="text-[11.5px] font-medium text-secondary">Total avkastning</span>
          <div
            className={`text-[20px] font-semibold tracking-[-0.02em] tabular-nums-lining leading-tight ${signedToneClass(
              summary.totalReturnPct
            )}`}
          >
            <PrivacyValue alwaysVisible>{formatPercent(summary.totalReturnPct, 1, true)}</PrivacyValue>
          </div>
          <div className="text-[11.5px] text-secondary tabular-nums-lining">
            <PrivacyValue>{formatSignedNOK(summary.totalReturnNok, 0)}</PrivacyValue>
            <span className="text-muted"> · ekskl. sparing</span>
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

      {/* SONE 2 — Analysis Row (2/3 Chart + 1/3 Exposure & Follow-ups) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3 items-start">
        <div className="xl:col-span-8 min-w-0">
          <ComparisonLineChart
            primaryLabel="Portefølje"
            primaryData={primarySeries}
            benchmarks={benchmarks}
            range={range}
            onRangeChange={setRange}
            height={255}
            maskPrimaryValue
          />
        </div>

        <div className="xl:col-span-4 flex flex-col gap-3 min-w-0">
          {/* Eksponering */}
          <Card
            title="Eksponering"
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
            bodyClassName="px-4 py-2.5"
          >
            <AllocationBarChart
              data={activeExposureSlices}
              height={Math.max(114, activeExposureSlices.length * 26 + 8)}
            />
          </Card>

          {/* Oppfølging */}
          <Card
            title="Oppfølging"
            action={
              <Badge variant={followUps.length > 0 ? "warning" : "neutral"}>
                {followUps.length}
              </Badge>
            }
            noPadding
          >
            {followUps.length === 0 ? (
              <div className="px-4 py-5 text-center text-[12.5px] text-secondary">
                Ingen åpne oppfølgingspunkter akkurat nå.
              </div>
            ) : (
              <ul className="divide-y divide-divider max-h-[164px] overflow-y-auto">
                {followUps.slice(0, 6).map((item) => (
                  <li key={item.id}>
                    <Link
                      href={item.href}
                      className="flex items-start justify-between gap-3 px-4 py-2 hover:bg-hover transition-colors group"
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

      {/* SONE 3 — Beholdningstabell */}
      <Card
        title="Beholdning"
        subtitle="Vekter beregnes kun av aksjeverdi (ekskl. BSU & høyrente) · Vektet CAGR vises per enkelt selskap"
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
          emptyMessage="Ingen aksjebeholdninger registrert ennå. Registrer en åpningsbalanse eller handel under Kontoer."
        />
      </Card>
    </PageContainer>
  );
}
