"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Check,
  ChevronDown,
  ChevronUp,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import { PageContainer } from "@/components/shell";
import {
  Badge,
  Button,
  Card,
  CardSkeleton,
  DataTable,
  EmptyState,
  Modal,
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
  DividendSnowballChart,
  MonthlyDividendChart,
  type DividendSnowballPoint as ChartSnowballPoint,
  type MonthlyDividendDatum,
} from "@/components/charts";
import {
  formatShortDate,
  getDividendFrequencyLabel,
  signedToneClass,
} from "@/components/shared";
import { computeDividendSnowball } from "@/lib/dividends";
import { useAppState } from "@/contexts/AppStateContext";
import { useToast } from "@/contexts/ToastContext";
import type {
  DividendCalendarEvent,
  DividendChangeEvent,
  DividendStockSummary,
  DividendsResponse,
} from "@/lib/types";

type TaxMode = "net" | "gross";
type MonthlyViewMode = "rolling12" | "calendar";
type DistTab = "byCompany" | "bySector";
type CalFilter = "all" | "upcoming" | "received";

function formatSpreadPp(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "–";
  const sign = value > 0 ? "+" : "";
  const formatted = new Intl.NumberFormat("nb-NO", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
  return `${sign}${formatted} pp`;
}

function ChangeBadge({ item }: { item: DividendChangeEvent }) {
  if (item.changeType === "increase") {
    return (
      <Badge variant="positive">
        <TrendingUp className="h-3 w-3" />
        <span>
          Økning {item.changePct !== null ? formatPercent(item.changePct, 1, true) : ""}
        </span>
      </Badge>
    );
  }
  if (item.changeType === "cut") {
    return (
      <Badge variant="negative">
        <TrendingDown className="h-3 w-3" />
        <span>
          Kutt {item.changePct !== null ? formatPercent(item.changePct, 1, true) : ""}
        </span>
      </Badge>
    );
  }
  return (
    <Badge variant="warning">
      <Sparkles className="h-3 w-3" />
      <span>Ekstraordinært</span>
    </Badge>
  );
}

export function DividendsPage() {
  const router = useRouter();
  const { dataVersion, bumpDataVersion } = useAppState();
  const toast = useToast();

  const [data, setData] = useState<DividendsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const [taxMode, setTaxMode] = useState<TaxMode>("net");
  const [includeInterest, setIncludeInterest] = useState(false);
  const [monthlyView, setMonthlyView] = useState<MonthlyViewMode>("rolling12");
  const [distTab, setDistTab] = useState<DistTab>("byCompany");
  const [calFilter, setCalFilter] = useState<CalFilter>("all");
  const [showProjections, setShowProjections] = useState(false);
  const [overrideEvent, setOverrideEvent] = useState<DividendCalendarEvent | null>(null);
  const [overrideAmountPerShare, setOverrideAmountPerShare] = useState("");
  const [overrideWhtPct, setOverrideWhtPct] = useState("");
  const [savingOverride, setSavingOverride] = useState(false);

  // Interactive Snowball controls (client-side live calculation)
  const [dripEnabled, setDripEnabled] = useState(true);
  const [snowballYears, setSnowballYears] = useState<5 | 7 | 10>(10);
  const [growthOverride, setGrowthOverride] = useState<number | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/dividends", { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error ?? "Kunne ikke laste utbyttedata.");
        }
        return res.json() as Promise<DividendsResponse>;
      })
      .then((payload) => {
        setData(payload);
        setError(null);
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError(err instanceof Error ? err.message : "Nettverksfeil ved lasting av utbytte.");
      });

    return () => controller.abort();
  }, [dataVersion, reloadTick]);

  const effectiveGrowthPct =
    growthOverride ??
    (data?.summary.weightedDividendGrowthPct !== null &&
    data?.summary.weightedDividendGrowthPct !== undefined
      ? Math.max(0, Math.min(20, Number(data.summary.weightedDividendGrowthPct.toFixed(1))))
      : data?.snowball.params.annualGrowthPct ?? 6);

  const isNet = taxMode === "net";
  const savingsBonus = data?.savingsInterestBonus;
  const hasSavingsBonus = Boolean(savingsBonus && savingsBonus.annualProjectedInterestNok > 0);
  const showInterest = includeInterest && hasSavingsBonus;

  const monthlyChartData: MonthlyDividendDatum[] = useMemo(() => {
    if (!data) return [];
    const sourceSeries =
      monthlyView === "rolling12" && data.monthlyRolling12Series?.length > 0
        ? data.monthlyRolling12Series
        : data.monthlySeries;

    const interestByMonth =
      showInterest && savingsBonus
        ? monthlyView === "rolling12"
          ? savingsBonus.monthlyRolling12InterestNok
          : savingsBonus.monthlyCalendarInterestNok
        : null;

    const extraByMonth = new Map<string, number>();
    for (const ev of data.calendar) {
      if (!ev.isExtraordinary) continue;
      const monthKey = ev.payDate.slice(0, 7);
      const amt = isNet ? ev.estimatedNetNok : ev.estimatedGrossNok;
      extraByMonth.set(monthKey, (extraByMonth.get(monthKey) ?? 0) + amt);
    }

    return sourceSeries.map((pt) => {
      const received = isNet ? pt.receivedNetNok : pt.receivedGrossNok;
      const expected = isNet ? pt.expectedNetNok : pt.expectedGrossNok;
      const extraTotal = extraByMonth.get(pt.month) ?? 0;
      const extra = Math.min(extraTotal, received + expected);
      const adjExpected = Math.max(0, expected - Math.min(extra, expected));
      const remainingExtra = Math.max(0, extra - Math.min(extra, expected));
      const adjReceived = Math.max(0, received - remainingExtra);
      const rawInterest = interestByMonth ? (interestByMonth[pt.month] ?? 0) : 0;

      return {
        month: pt.label,
        receivedNok: Math.round(adjReceived),
        expectedNok: Math.round(adjExpected),
        extraordinaryNok: extra > 0 ? Math.round(extra) : undefined,
        interestNok: rawInterest > 0 ? Math.round(rawInterest) : undefined,
      };
    });
  }, [data, isNet, monthlyView, showInterest, savingsBonus]);

  const liveSnowball = useMemo(() => {
    if (!data) return null;
    return computeDividendSnowball({
      baseAnnualNetNok: data.summary.projectedAnnualNetNok,
      baseAnnualGrossNok: data.summary.projectedAnnualGrossNok,
      annualGrowthPct: effectiveGrowthPct,
      dripEnabled,
      portfolioYieldPct: isNet
        ? data.summary.portfolioCurrentYieldNetPct
        : data.summary.portfolioCurrentYieldGrossPct,
      years: snowballYears,
      startYear: data.snowball.params.startYear,
    });
  }, [data, effectiveGrowthPct, dripEnabled, isNet, snowballYears]);

  const snowballChartData: ChartSnowballPoint[] = useMemo(() => {
    if (!liveSnowball) return [];
    const ratio =
      !isNet &&
      data &&
      data.summary.projectedAnnualNetNok > 0 &&
      data.summary.projectedAnnualGrossNok > 0
        ? data.summary.projectedAnnualGrossNok / data.summary.projectedAnnualNetNok
        : 1;

    return liveSnowball.points.map((pt) => ({
      year: pt.year,
      label: String(pt.calendarYear),
      annualWithoutDripNok: isNet ? pt.annualNetWithoutDripNok : pt.annualGrossWithoutDripNok,
      annualWithDripNok: isNet ? pt.annualNetWithDripNok : pt.annualGrossWithDripNok,
      cumulativeNok:
        (dripEnabled ? pt.cumulativeNetWithDripNok : pt.cumulativeNetWithoutDripNok) * ratio,
    }));
  }, [liveSnowball, isNet, data, dripEnabled]);

  const declaredCalendar = useMemo(
    () => (data?.calendar ?? []).filter((e) => e.isDeclared),
    [data]
  );

  const projectedCalendar = useMemo(
    () => (data?.calendar ?? []).filter((e) => !e.isDeclared),
    [data]
  );

  const calendarCounts = useMemo(() => {
    return {
      all: declaredCalendar.length,
      upcoming: declaredCalendar.filter((e) => e.status === "upcoming").length,
      received: declaredCalendar.filter((e) => e.status === "received").length,
    };
  }, [declaredCalendar]);

  const filteredCalendar = useMemo(() => {
    if (calFilter === "all") return declaredCalendar;
    return declaredCalendar.filter((e) => e.status === calFilter);
  }, [declaredCalendar, calFilter]);

  const handleSaveManualOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!overrideEvent) return;
    const parsedDps = Number(overrideAmountPerShare.replace(",", "."));
    const parsedWht = Number(overrideWhtPct.replace(",", "."));
    if (!Number.isFinite(parsedDps) || parsedDps <= 0) {
      toast.error("Ugyldig beløp", "Utbytte per aksje må være større enn 0.");
      return;
    }

    setSavingOverride(true);
    try {
      const res = await fetch("/api/dividends/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ticker: overrideEvent.ticker,
          ex_date: overrideEvent.exDate,
          pay_date: overrideEvent.payDate,
          shares: overrideEvent.sharesOnExDate,
          amount_per_share: parsedDps,
          currency: overrideEvent.currency,
          fx_rate: overrideEvent.fxRateToNok,
          withholding_tax_pct: Number.isFinite(parsedWht)
            ? parsedWht
            : overrideEvent.withholdingTaxPct,
          is_extraordinary: overrideEvent.isExtraordinary,
          note: `Manuelt overstyrt utbytte (${overrideEvent.payDate})`,
        }),
      });

      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error("Kunne ikke lagre overstyring", body.error);
        return;
      }

      toast.success(
        "Utbytte bokført",
        `Justert utbytte for ${overrideEvent.ticker} er lagret i transactions.csv.`
      );
      setOverrideEvent(null);
      bumpDataVersion();
      setReloadTick((n) => n + 1);
    } catch {
      toast.error("Nettverksfeil", "Kunne ikke lagre utbytteoverstyring.");
    } finally {
      setSavingOverride(false);
    }
  };

  const stockColumns: DataTableColumn<DividendStockSummary>[] = useMemo(
    () => [
      {
        key: "ticker",
        header: "Selskap",
        sortable: true,
        sortValue: (s) => s.ticker,
        render: (s) => (
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="font-semibold text-primary">{s.ticker}</span>
              {s.status === "watchlist" && (
                <span className="text-[10.5px] text-muted">Watchlist</span>
              )}
            </div>
            <div className="text-[11.5px] text-secondary truncate max-w-[165px]">
              {s.name}
            </div>
          </div>
        ),
      },
      {
        key: "projected",
        header: "Projisert / år",
        align: "right",
        sortable: true,
        sortValue: (s) => (isNet ? s.projectedAnnualNetNok : s.projectedAnnualGrossNok),
        render: (s) => (
          <PrivacyValue className="font-semibold text-primary">
            {formatNOK(isNet ? s.projectedAnnualNetNok : s.projectedAnnualGrossNok, 0)}
          </PrivacyValue>
        ),
      },
      {
        key: "yoc",
        header: "YoC vs. Nå",
        align: "right",
        sortable: true,
        sortValue: (s) => (isNet ? s.yieldOnCostNetPct : s.yieldOnCostGrossPct),
        render: (s) => {
          const yoc = isNet ? s.yieldOnCostNetPct : s.yieldOnCostGrossPct;
          const cur = isNet ? s.currentYieldNetPct : s.currentYieldGrossPct;
          const spread = isNet ? s.yieldSpreadNetPct : s.yieldSpreadGrossPct;
          return (
            <div
              title="Yield on Cost (NOK mot eksakt NOK-kostbase inkl. kjøps-FX) sammenlignet med dagens direkteavkastning"
            >
              <div className="flex items-baseline justify-end gap-1.5">
                <span className="font-semibold text-primary">
                  {yoc !== null ? formatPercent(yoc, 2) : "–"}
                </span>
                {spread !== null && (
                  <span className={`text-[11px] font-medium ${signedToneClass(spread)}`}>
                    {formatSpreadPp(spread)}
                  </span>
                )}
              </div>
              <div className="text-[11px] text-muted">
                Nå: {cur !== null ? formatPercent(cur, 2) : "–"}
              </div>
            </div>
          );
        },
      },
      {
        key: "cagr",
        header: "Utbytte-CAGR",
        align: "right",
        sortable: true,
        sortValue: (s) => s.dividendCagr3yPct ?? s.dividendCagr5yPct,
        render: (s) => {
          const c3 = s.dividendCagr3yPct;
          const c5 = s.dividendCagr5yPct;
          if (c3 === null && c5 === null) return <span className="text-muted">–</span>;
          const primary = c3 ?? c5;
          return (
            <div>
              <div className={`font-medium ${signedToneClass(primary)}`}>
                {primary !== null ? formatPercent(primary, 1, true) : "–"}
              </div>
              <div className="text-[10.5px] text-muted">
                {c3 !== null && c5 !== null
                  ? `3å / 5å: ${formatPercent(c5, 1, true)}`
                  : c3 !== null
                    ? "3 år"
                    : "5 år"}
              </div>
            </div>
          );
        },
      },
      {
        key: "payout",
        header: "Payout EPS / FCF",
        align: "right",
        sortable: true,
        sortValue: (s) => s.payoutRatioFcfPct ?? s.payoutRatioEpsPct,
        render: (s) => {
          const eps = s.payoutRatioEpsPct;
          const fcf = s.payoutRatioFcfPct;
          if (eps === null && fcf === null) return <span className="text-muted">–</span>;
          const highWarning = (fcf !== null && fcf > 85) || (eps !== null && eps > 90);
          return (
            <span className={highWarning ? "text-warning font-medium" : "text-primary"}>
              {eps !== null ? formatPercent(eps, 0) : "–"}{" "}
              <span className="text-muted">/</span>{" "}
              {fcf !== null ? formatPercent(fcf, 0) : "–"}
            </span>
          );
        },
      },
      {
        key: "frequency",
        header: "Frekvens",
        sortable: true,
        sortValue: (s) => s.frequency,
        render: (s) => (
          <span className="text-secondary">{getDividendFrequencyLabel(s.frequency)}</span>
        ),
      },
      {
        key: "wht",
        header: "Kildeskatt",
        align: "right",
        sortable: true,
        sortValue: (s) => s.withholdingTaxPct,
        render: (s) => (
          <span
            className="text-secondary"
            title={
              s.withholdingTaxSource === "override"
                ? "Manuelt overstyrt i dividends.yaml"
                : "Automatisk land-standard"
            }
          >
            {formatPercent(s.withholdingTaxPct, 0)}
          </span>
        ),
      },
      {
        key: "nextEx",
        header: "Neste ex-dato",
        align: "right",
        sortable: true,
        sortValue: (s) => s.nextExDate ?? "9999-99-99",
        render: (s) => {
          if (!s.nextExDate) {
            return <span className="text-muted">–</span>;
          }
          return (
            <div>
              <div className="inline-flex items-center justify-end gap-1.5 text-primary">
                <span>{formatShortDate(s.nextExDate)}</span>
                {s.nextIsEstimated && (
                  <span
                    title="Estimert fremtidig dato basert på utbyttehistorikk"
                    className="px-1 py-px rounded-[4px] bg-control border border-hairline text-[10px] font-medium text-muted leading-tight"
                  >
                    Est.
                  </span>
                )}
              </div>
              {s.nextDps !== null && (
                <div className="text-[11px] text-muted">
                  {formatCurrency(s.nextDps, s.currency, 2)}/aksje
                </div>
              )}
            </div>
          );
        },
      },
    ],
    [isNet]
  );

  if (error && !data) {
    return (
      <PageContainer>
        <Card>
          <EmptyState
            title="Kunne ikke laste utbyttemodulen"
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

  if (!data || !liveSnowball) {
    return (
      <PageContainer className="py-3 space-y-3">
        <div className="bg-surface border border-hairline rounded-[8px] p-4 grid grid-cols-2 lg:grid-cols-5 gap-4">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="space-y-2">
              <Skeleton className="h-3 w-24" />
              <Skeleton className="h-6 w-28" />
            </div>
          ))}
        </div>
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-3">
          <div className="xl:col-span-7 space-y-3">
            <CardSkeleton rows={6} />
            <CardSkeleton rows={6} />
          </div>
          <div className="xl:col-span-5 space-y-3">
            <CardSkeleton rows={5} />
            <CardSkeleton rows={5} />
          </div>
        </div>
        <TableSkeleton rows={5} cols={8} />
      </PageContainer>
    );
  }

  const { summary, stocks, recentChanges, distribution } = data;
  const projectedAnnual = isNet
    ? summary.projectedAnnualNetNok
    : summary.projectedAnnualGrossNok;
  const monthlyAvg = isNet ? summary.monthlyAverageNetNok : summary.monthlyAverageGrossNok;
  const receivedYtd = isNet ? summary.receivedYtdNetNok : summary.receivedYtdGrossNok;
  const receivedLtm = isNet ? summary.receivedLtmNetNok : summary.receivedLtmGrossNok;
  const receivedAllTime = isNet
    ? summary.receivedAllTimeNetNok
    : summary.receivedAllTimeGrossNok;

  const annualInterestBonus = showInterest && savingsBonus ? savingsBonus.annualProjectedInterestNok : 0;
  const displayedProjectedAnnual = projectedAnnual + annualInterestBonus;
  const displayedMonthlyAvg = showInterest
    ? displayedProjectedAnnual / 12
    : monthlyAvg;
  const displayedReceivedYtd =
    receivedYtd + (showInterest && savingsBonus ? savingsBonus.receivedYtdInterestNok : 0);
  const displayedReceivedLtm =
    receivedLtm + (showInterest && savingsBonus ? savingsBonus.receivedLtmInterestNok : 0);
  const displayedReceivedAllTime =
    receivedAllTime + (showInterest && savingsBonus ? savingsBonus.receivedAllTimeInterestNok : 0);

  const portfolioYoc = isNet
    ? summary.portfolioYieldOnCostNetPct
    : summary.portfolioYieldOnCostGrossPct;
  const portfolioCurrentYield = isNet
    ? summary.portfolioCurrentYieldNetPct
    : summary.portfolioCurrentYieldGrossPct;
  const portfolioYieldSpread = isNet
    ? summary.yieldSpreadNetPct
    : summary.yieldSpreadGrossPct;

  const finalYearSnowball = isNet
    ? liveSnowball.finalYearNetNok
    : liveSnowball.finalYearGrossNok;
  const dripBonusFinal =
    liveSnowball.dripBonusFinalYearNetNok *
    (!isNet && summary.projectedAnnualNetNok > 0
      ? summary.projectedAnnualGrossNok / summary.projectedAnnualNetNok
      : 1);

  return (
    <PageContainer className="py-3 space-y-3">
      {/* Top Netto / Brutto & optional savings interest bonus bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2.5">
          <div
            role="group"
            aria-label="Netto eller brutto utbytte"
            className="inline-flex items-center p-0.5 rounded-[6px] bg-control border border-hairline text-[12px] font-medium"
          >
            <button
              type="button"
              data-testid="dividend-mode-net"
              onClick={() => setTaxMode("net")}
              className={`px-2.5 py-1 rounded-[4px] transition-colors cursor-pointer ${
                isNet ? "bg-accent text-white" : "text-secondary hover:text-primary"
              }`}
            >
              Netto (etter kildeskatt)
            </button>
            <button
              type="button"
              data-testid="dividend-mode-gross"
              onClick={() => setTaxMode("gross")}
              className={`px-2.5 py-1 rounded-[4px] transition-colors cursor-pointer ${
                !isNet ? "bg-accent text-white" : "text-secondary hover:text-primary"
              }`}
            >
              Brutto
            </button>
          </div>

          {hasSavingsBonus && (
            <button
              type="button"
              role="switch"
              aria-checked={includeInterest}
              data-testid="dividend-include-interest-toggle"
              onClick={() => setIncludeInterest((v) => !v)}
              className={`inline-flex items-center gap-1.5 h-[30px] px-2.5 rounded-[6px] border text-[12px] font-medium transition-colors cursor-pointer ${
                includeInterest
                  ? "bg-warning-soft border-warning/35 text-warning"
                  : "bg-control border-hairline text-secondary hover:text-primary"
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full shrink-0 ${
                  includeInterest ? "bg-warning" : "bg-muted"
                }`}
              />
              <span>Inkl. renteinntekter (BSU &amp; høyrente)</span>
            </button>
          )}

          <span className="hidden xl:inline text-[11.5px] text-muted">
            Land-standard: 0 % NO · 15 % US/SE/CA · 27 % DK
          </span>
        </div>

        <span className="text-[11.5px] text-muted tabular-nums-lining">
          {summary.dividendPayersCount} utbytteselskaper i porteføljen
        </span>
      </div>

      {/* SONE 1 — Flat 5-cell KPI Strip */}
      <section
        aria-label="Utbytte-nøkkeltall"
        className="bg-surface border border-hairline rounded-[8px] grid grid-cols-2 lg:grid-cols-5 divide-y lg:divide-y-0 lg:divide-x divide-divider"
      >
        <div className="px-4 py-2.5 flex flex-col justify-between gap-0.5 col-span-2 lg:col-span-1">
          <span className="text-[11.5px] font-medium text-secondary">
            {showInterest
              ? `Projisert årsinntekt (${isNet ? "netto" : "brutto"})`
              : `Projisert årsutbytte (${isNet ? "netto" : "brutto"})`}
          </span>
          <div
            data-testid="kpi-projected-dividend"
            className="text-[20px] font-semibold text-accent-text tracking-[-0.02em] tabular-nums-lining leading-tight"
          >
            <PrivacyValue>{formatNOK(displayedProjectedAnnual, 0)}</PrivacyValue>
          </div>
          {showInterest && savingsBonus ? (
            <div
              className="text-[11.5px] text-warning tabular-nums-lining"
              title="BSU utbetales 1. januar · Høyrentekonto utbetales månedlig"
            >
              Herav renter:{" "}
              <PrivacyValue className="font-medium">
                +{formatNOK(savingsBonus.annualProjectedInterestNok, 0)}
              </PrivacyValue>
              /år <span className="text-muted">(BSU + høyrente)</span>
            </div>
          ) : (
            <div className="text-[11.5px] text-muted tabular-nums-lining">
              Snitt <PrivacyValue className="text-secondary">{formatNOK(displayedMonthlyAvg, 0)}</PrivacyValue>{" "}
              / mnd
            </div>
          )}
        </div>

        <div className="px-4 py-2.5 flex flex-col justify-between gap-0.5">
          <span className="text-[11.5px] font-medium text-secondary">Mottatt YTD</span>
          <div className="text-[20px] font-semibold text-primary tracking-[-0.02em] tabular-nums-lining leading-tight">
            <PrivacyValue>{formatNOK(displayedReceivedYtd, 0)}</PrivacyValue>
          </div>
          <div className="text-[11.5px] text-muted tabular-nums-lining">
            {displayedProjectedAnnual > 0
              ? `${formatPercent((displayedReceivedYtd / displayedProjectedAnnual) * 100, 0)} av årsestimat`
              : "Hittil i år"}
            {showInterest && savingsBonus && savingsBonus.receivedYtdInterestNok > 0
              ? " · inkl. renter"
              : ""}
          </div>
        </div>

        <div className="px-4 py-2.5 flex flex-col justify-between gap-0.5">
          <span className="text-[11.5px] font-medium text-secondary">Siste 12 mnd (LTM)</span>
          <div className="text-[20px] font-semibold text-primary tracking-[-0.02em] tabular-nums-lining leading-tight">
            <PrivacyValue>{formatNOK(displayedReceivedLtm, 0)}</PrivacyValue>
          </div>
          <div className="text-[11.5px] text-muted tabular-nums-lining">
            {showInterest ? "Utbytte + bokført rente siste år" : "Faktisk registrert siste år"}
          </div>
        </div>

        <div className="px-4 py-2.5 flex flex-col justify-between gap-0.5">
          <span className="text-[11.5px] font-medium text-secondary">Totalt siden start</span>
          <div className="text-[20px] font-semibold text-primary tracking-[-0.02em] tabular-nums-lining leading-tight">
            <PrivacyValue>{formatNOK(displayedReceivedAllTime, 0)}</PrivacyValue>
          </div>
          <div className="text-[11.5px] text-muted tabular-nums-lining">
            {showInterest ? "Akkumulert utbytte og renter" : "Akkumulert utbyttehistorikk"}
          </div>
        </div>

        <div className="px-4 py-2.5 flex flex-col justify-between gap-0.5">
          <span className="text-[11.5px] font-medium text-secondary">YoC vs. Dagens yield</span>
          <div
            data-testid="kpi-yoc-spread"
            className="flex items-baseline gap-2 leading-tight tabular-nums-lining"
          >
            <span className="text-[20px] font-semibold text-accent-text tracking-[-0.02em]">
              <PrivacyValue alwaysVisible>{formatPercent(portfolioYoc, 2)}</PrivacyValue>
            </span>
            <span className={`text-[12px] font-semibold ${signedToneClass(portfolioYieldSpread)}`}>
              {formatSpreadPp(portfolioYieldSpread)}
            </span>
          </div>
          <div className="text-[11.5px] text-muted tabular-nums-lining">
            Dagens yield: {formatPercent(portfolioCurrentYield, 2)} (NOK-kostbase)
          </div>
        </div>
      </section>

      {/* SONE 2 — Monthly chart & Snowball (7 cols) + Recent changes & Distribution (5 cols) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3 items-start">
        <div className="xl:col-span-7 space-y-3 min-w-0">
          <Card
            title={
              showInterest
                ? `Månedlig utbytte og renter (${isNet ? "netto" : "brutto"} NOK)`
                : `Månedlig utbytte (${isNet ? "netto" : "brutto"} NOK)`
            }
            subtitle={
              monthlyView === "rolling12"
                ? showInterest
                  ? "Neste 12 måneder fremover inkl. BSU (jan) og månedlig høyrente"
                  : "Neste 12 måneder fremover (rullerende fra inneværende måned)"
                : showInterest
                  ? "Inneværende kalenderår (jan–des) inkl. BSU og månedlig høyrente"
                  : "Inneværende kalenderår (jan–des: mottatt solid, forventet stiplet)"
            }
            action={
              <TabPills
                size="sm"
                activeId={monthlyView}
                onChange={(id) => setMonthlyView(id as MonthlyViewMode)}
                items={[
                  { id: "rolling12", label: "Neste 12 mnd" },
                  { id: "calendar", label: "Kalenderår" },
                ]}
              />
            }
          >
            <MonthlyDividendChart data={monthlyChartData} height={215} maskValues />
          </Card>

          <Card
            title="Utbyttesnøball"
            subtitle="Projisert årsutbytte med og uten reinvestering (DRIP)"
            action={
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  role="switch"
                  aria-checked={dripEnabled}
                  data-testid="snowball-drip-toggle"
                  onClick={() => setDripEnabled((v) => !v)}
                  className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-[5px] border text-[11.5px] font-medium transition-colors cursor-pointer ${
                    dripEnabled
                      ? "bg-accent-soft border-accent/35 text-accent-text"
                      : "bg-control border-hairline text-secondary hover:text-primary"
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      dripEnabled ? "bg-accent" : "bg-muted"
                    }`}
                  />
                  <span>DRIP {dripEnabled ? "PÅ" : "AV"}</span>
                </button>

                <div className="inline-flex items-center p-0.5 rounded-[5px] bg-control border border-hairline text-[11.5px] font-medium">
                  {([5, 7, 10] as const).map((yrs) => (
                    <button
                      key={yrs}
                      type="button"
                      onClick={() => setSnowballYears(yrs)}
                      className={`px-2 py-0.5 rounded-[4px] tabular-nums-lining cursor-pointer transition-colors ${
                        snowballYears === yrs
                          ? "bg-accent text-white"
                          : "text-secondary hover:text-primary"
                      }`}
                    >
                      {yrs} år
                    </button>
                  ))}
                </div>
              </div>
            }
          >
            <div className="space-y-3">
              {/* Interactive growth rate slider */}
              <div className="flex flex-wrap items-center justify-between gap-3 pb-2 border-b border-divider text-[12px]">
                <div className="flex items-center gap-3 flex-1 min-w-[220px]">
                  <label
                    htmlFor="snowball-growth-slider"
                    className="text-secondary whitespace-nowrap"
                  >
                    Utbyttevekst / år:
                  </label>
                  <input
                    id="snowball-growth-slider"
                    type="range"
                    min={0}
                    max={15}
                    step={0.5}
                    value={effectiveGrowthPct}
                    onChange={(e) => setGrowthOverride(Number(e.target.value))}
                    className="flex-1 max-w-[180px] h-1.5 bg-control rounded-full appearance-none cursor-pointer accent-accent"
                  />
                  <span className="font-semibold text-primary tabular-nums-lining w-12">
                    {formatPercent(effectiveGrowthPct, 1)}
                  </span>
                </div>

                <div className="flex items-center gap-3 text-[12px] tabular-nums-lining">
                  <span className="text-secondary">
                    År {snowballYears}:{" "}
                    <strong className="text-accent-text">
                      <PrivacyValue>{formatNOK(finalYearSnowball, 0)}</PrivacyValue>
                    </strong>
                  </span>
                  {dripEnabled && dripBonusFinal > 0 && (
                    <span className="text-muted">
                      DRIP-effekt:{" "}
                      <strong className="text-primary">
                        +<PrivacyValue>{formatNOK(dripBonusFinal, 0)}</PrivacyValue>
                      </strong>
                    </span>
                  )}
                </div>
              </div>

              <DividendSnowballChart
                data={snowballChartData}
                dripEnabled={dripEnabled}
                height={215}
                maskValues
              />
            </div>
          </Card>
        </div>

        <div className="xl:col-span-5 space-y-3 min-w-0">
          {/* Siste utbytteendringer */}
          <Card
            title="Siste utbytteendringer"
            subtitle="Automatisk detekterte økninger, kutt og ekstraordinære utbytter"
            action={<Badge variant="neutral">{recentChanges.length}</Badge>}
            noPadding
          >
            {recentChanges.length === 0 ? (
              <div className="px-4 py-6 text-center text-[12.5px] text-secondary">
                Ingen registrerte utbytteendringer i perioden.
              </div>
            ) : (
              <ul className="divide-y divide-divider max-h-[250px] overflow-y-auto">
                {recentChanges.map((item) => (
                  <li key={item.id}>
                    <Link
                      href={`/companies/${encodeURIComponent(item.ticker)}`}
                      className="block px-4 py-2.5 hover:bg-hover transition-colors"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-semibold text-[12.5px] text-primary">
                            {item.ticker}
                          </span>
                          <span className="text-[11.5px] text-secondary truncate">
                            {item.companyName}
                          </span>
                        </div>
                        <ChangeBadge item={item} />
                      </div>
                      <p className="text-[12px] text-secondary mt-1 leading-snug">
                        {item.summary}
                      </p>
                      <div className="text-[11px] text-muted mt-0.5 tabular-nums-lining">
                        {formatShortDate(item.date)}
                      </div>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {/* Fordeling (Selskap / Sektor) — kollisjonsfri med maxItems={10} */}
          <Card
            title="Utbyttefordeling"
            subtitle="Andel av projisert årsutbytte"
            action={
              <TabPills
                size="sm"
                activeId={distTab}
                onChange={(id) => setDistTab(id as DistTab)}
                items={[
                  { id: "byCompany", label: "Selskap" },
                  { id: "bySector", label: "Sektor" },
                ]}
              />
            }
          >
            <AllocationBarChart data={distribution[distTab]} maxItems={10} />
          </Card>
        </div>
      </div>

      {/* SONE 3A — Utbyttekalender: KUN deklarerte/bekreftede utbytter + skjulte projeksjoner */}
      <Card
        title="Utbyttekalender"
        subtitle="Viser kun deklarerte og utbetalte utbytter · Estimerte projeksjoner ligger lukket under"
        action={
          <TabPills
            size="sm"
            activeId={calFilter}
            onChange={(id) => setCalFilter(id as CalFilter)}
            items={[
              { id: "all", label: "Alle", count: calendarCounts.all },
              { id: "upcoming", label: "Kommende", count: calendarCounts.upcoming },
              { id: "received", label: "Utbetalt", count: calendarCounts.received },
            ]}
          />
        }
        noPadding
      >
        {filteredCalendar.length === 0 ? (
          <div className="px-4 py-6 text-center text-[12.5px] text-secondary">
            Ingen nye utbytter deklarert ennå — se estimerte projeksjoner under.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-[12.5px] tabular-nums-lining">
              <thead>
                <tr className="border-b border-hairline text-secondary text-[11.5px]">
                  <th className="px-3 py-2 text-left font-medium">Selskap</th>
                  <th className="px-3 py-2 text-left font-medium">Ex-dato</th>
                  <th className="px-3 py-2 text-left font-medium">Utbetalingsdato</th>
                  <th className="px-3 py-2 text-right font-medium">Aksjer</th>
                  <th className="px-3 py-2 text-right font-medium">Per aksje</th>
                  <th className="px-3 py-2 text-right font-medium">
                    Beløp ({isNet ? "netto" : "brutto"})
                  </th>
                  <th className="px-3 py-2 text-right font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-divider">
                {filteredCalendar.map((ev) => {
                  const estimatedNok = isNet ? ev.estimatedNetNok : ev.estimatedGrossNok;
                  return (
                    <tr key={ev.id} className="hover:bg-hover/60 transition-colors">
                      <td className="px-3 py-2">
                        <Link
                          href={`/companies/${encodeURIComponent(ev.ticker)}`}
                          className="group inline-flex items-center gap-2"
                        >
                          <span className="font-semibold text-primary group-hover:text-accent-text transition-colors">
                            {ev.ticker}
                          </span>
                          <span className="text-[11.5px] text-secondary hidden sm:inline">
                            {ev.companyName}
                          </span>
                        </Link>
                      </td>
                      <td className="px-3 py-2 text-secondary">{formatShortDate(ev.exDate)}</td>
                      <td className="px-3 py-2 text-primary font-medium">
                        {formatShortDate(ev.payDate)}
                      </td>
                      <td className="px-3 py-2 text-right text-primary">
                        <PrivacyValue>
                          {formatNumber(ev.sharesOnExDate, ev.sharesOnExDate % 1 === 0 ? 0 : 2)}
                        </PrivacyValue>
                      </td>
                      <td className="px-3 py-2 text-right">
                        <span className="text-primary">
                          {formatCurrency(ev.amountPerShare, ev.currency, 2)}
                        </span>
                        {ev.isExtraordinary && (
                          <Badge variant="warning" className="ml-1.5">
                            Ekstra
                          </Badge>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right font-semibold text-primary">
                        <PrivacyValue>{formatNOK(estimatedNok, 0)}</PrivacyValue>
                      </td>
                      <td className="px-3 py-2 text-right">
                        {ev.status === "received" ? (
                          <div className="inline-flex items-center justify-end gap-2">
                            {ev.autoRecorded && (
                              <span className="text-[10.5px] text-muted hidden md:inline">
                                Auto på utbet.dag
                              </span>
                            )}
                            <Badge variant="positive">
                              <Check className="h-3 w-3" />
                              <span>Utbetalt</span>
                            </Badge>
                            {ev.autoRecorded && (
                              <button
                                type="button"
                                title="Overstyr beløp manuelt hvis bankutbetalingen avvek"
                                onClick={() => {
                                  setOverrideEvent(ev);
                                  setOverrideAmountPerShare(String(ev.amountPerShare));
                                  setOverrideWhtPct(String(ev.withholdingTaxPct));
                                }}
                                className="p-1 rounded-[4px] text-muted hover:text-primary hover:bg-control transition-colors cursor-pointer"
                              >
                                <SlidersHorizontal className="h-3 w-3" />
                              </button>
                            )}
                          </div>
                        ) : (
                          <Badge variant="neutral">Deklarert</Badge>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Lukket som standard: utvidbar seksjon for estimerte fremtidige projeksjoner */}
        {projectedCalendar.length > 0 && (
          <div className="border-t border-divider">
            <button
              type="button"
              data-testid="toggle-dividend-projections"
              aria-expanded={showProjections}
              onClick={() => setShowProjections((v) => !v)}
              className="w-full px-4 py-2.5 flex items-center justify-between gap-2 text-[12px] font-medium text-secondary hover:text-primary hover:bg-hover/50 transition-colors cursor-pointer"
            >
              <span className="inline-flex items-center gap-2">
                {showProjections ? (
                  <ChevronUp className="h-3.5 w-3.5 text-muted" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5 text-muted" />
                )}
                <span>Vis projeksjoner ({projectedCalendar.length})</span>
              </span>
              <span className="text-[11px] font-normal text-muted hidden sm:inline">
                Estimerte fremtidige datoer basert på utbyttehistorikk
              </span>
            </button>

            {showProjections && (
              <div className="border-t border-divider overflow-x-auto bg-canvas/50">
                <table className="w-full border-collapse text-[12.5px] tabular-nums-lining">
                  <thead>
                    <tr className="border-b border-hairline text-muted text-[11px]">
                      <th className="px-3 py-1.5 text-left font-medium">Selskap</th>
                      <th className="px-3 py-1.5 text-left font-medium">Est. ex-dato</th>
                      <th className="px-3 py-1.5 text-left font-medium">Est. utbetaling</th>
                      <th className="px-3 py-1.5 text-right font-medium">Aksjer</th>
                      <th className="px-3 py-1.5 text-right font-medium">Est. per aksje</th>
                      <th className="px-3 py-1.5 text-right font-medium">
                        Est. beløp ({isNet ? "netto" : "brutto"})
                      </th>
                      <th className="px-3 py-1.5 text-right font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-divider">
                    {projectedCalendar.map((ev) => {
                      const estimatedNok = isNet ? ev.estimatedNetNok : ev.estimatedGrossNok;
                      return (
                        <tr key={ev.id} className="hover:bg-hover/50 transition-colors">
                          <td className="px-3 py-2">
                            <Link
                              href={`/companies/${encodeURIComponent(ev.ticker)}`}
                              className="group inline-flex items-center gap-2"
                            >
                              <span className="font-medium text-primary group-hover:text-accent-text transition-colors">
                                {ev.ticker}
                              </span>
                              <span className="text-[11.5px] text-secondary hidden sm:inline">
                                {ev.companyName}
                              </span>
                            </Link>
                          </td>
                          <td className="px-3 py-2 text-secondary">{formatShortDate(ev.exDate)}</td>
                          <td className="px-3 py-2 text-secondary">{formatShortDate(ev.payDate)}</td>
                          <td className="px-3 py-2 text-right text-secondary">
                            <PrivacyValue>
                              {formatNumber(ev.sharesOnExDate, ev.sharesOnExDate % 1 === 0 ? 0 : 2)}
                            </PrivacyValue>
                          </td>
                          <td className="px-3 py-2 text-right text-secondary">
                            {formatCurrency(ev.amountPerShare, ev.currency, 2)}
                          </td>
                          <td className="px-3 py-2 text-right font-medium text-secondary">
                            <PrivacyValue>{formatNOK(estimatedNok, 0)}</PrivacyValue>
                          </td>
                          <td className="px-3 py-2 text-right">
                            <Badge variant="neutral">Estimert</Badge>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </Card>

      {/* SONE 3B — Sorterbar utbyttetabell per selskap */}
      <Card
        title="Utbytteaksjer"
        subtitle="YoC beregnes i NOK mot eksakt NOK-kostbase (inkl. kjøps-FX) · Klikk rad for overstyring i dividends.yaml"
        noPadding
      >
        <DataTable
          data={stocks}
          columns={stockColumns}
          rowKey={(s) => s.ticker}
          defaultSortKey="projected"
          defaultSortDirection="desc"
          compact
          onRowClick={(s) => router.push(`/companies/${encodeURIComponent(s.ticker)}`)}
          emptyMessage="Ingen selskaper i universet."
        />
      </Card>

      {/* Discreet Manual Override Modal for auto-recorded dividend discrepancy */}
      <Modal
        open={overrideEvent !== null}
        onClose={() => setOverrideEvent(null)}
        title={
          overrideEvent ? `Overstyr utbetaling — ${overrideEvent.ticker}` : ""
        }
        subtitle="Bokfør eksakt avvikende beløp i transactions.csv"
        size="sm"
      >
        {overrideEvent && (
          <form onSubmit={handleSaveManualOverride} className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="div-ov-dps"
                  className="block text-[11.5px] font-medium text-secondary mb-1"
                >
                  Brutto per aksje ({overrideEvent.currency})
                </label>
                <input
                  id="div-ov-dps"
                  type="number"
                  step="any"
                  min="0.0001"
                  value={overrideAmountPerShare}
                  onChange={(e) => setOverrideAmountPerShare(e.target.value)}
                  required
                  className="w-full h-9 px-2.5 rounded-[6px] bg-control border border-hairline text-[13px] text-primary tabular-nums-lining"
                />
              </div>
              <div>
                <label
                  htmlFor="div-ov-wht"
                  className="block text-[11.5px] font-medium text-secondary mb-1"
                >
                  Kildeskatt (%)
                </label>
                <input
                  id="div-ov-wht"
                  type="number"
                  step="0.5"
                  min="0"
                  max="50"
                  value={overrideWhtPct}
                  onChange={(e) => setOverrideWhtPct(e.target.value)}
                  className="w-full h-9 px-2.5 rounded-[6px] bg-control border border-hairline text-[13px] text-primary tabular-nums-lining"
                />
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-divider">
              <Button type="button" variant="secondary" onClick={() => setOverrideEvent(null)}>
                Avbryt
              </Button>
              <Button type="submit" variant="primary" loading={savingOverride}>
                Lagre justering
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </PageContainer>
  );
}
