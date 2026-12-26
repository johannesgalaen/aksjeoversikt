"use client";

import React, { useMemo, useState } from "react";
import { ExternalLink } from "lucide-react";
import {
  Card,
  PrivacyValue,
  StatsGrid,
  formatCurrency,
  formatNOK,
  formatNumber,
  formatPercent,
  type StatsColumn,
} from "@/components/ui";
import {
  PriceAreaChart,
  type PricePoint,
  type TimeRange,
  type TradeMarker,
} from "@/components/charts";
import {
  InlineMarkdown,
  daysUntilIso,
  formatCompactCurrency,
  formatCountdownLabel,
  formatShortDate,
  formatSignedNOK,
  formatTickerChip,
  signedToneClass,
} from "@/components/shared";
import { useAppState } from "@/contexts/AppStateContext";
import type { CompanyDetailResponse } from "@/lib/types";

export interface CompanyOverviewTabProps {
  data: CompanyDetailResponse;
  chartPoints: PricePoint[];
  chartRange: TimeRange;
  onChartRangeChange: (nextRange: TimeRange) => void;
}

export function CompanyOverviewTab({
  data,
  chartPoints,
  chartRange,
  onChartRangeChange,
}: CompanyOverviewTabProps) {
  const { openCommandPalette } = useAppState();
  const { company, quote, fxRateToNok, holding, thesis, valuation, valuationSummary, quarters } =
    data;

  const isForeign = company.currency.toUpperCase() !== "NOK";
  const [displayCurrency, setDisplayCurrency] = useState<"local" | "nok">("local");

  const activeCurrency = displayCurrency === "nok" && isForeign ? "NOK" : company.currency;
  const fxMult = displayCurrency === "nok" && isForeign ? fxRateToNok : 1;

  const convertPrice = (val: number | null | undefined): number | null => {
    if (val === null || val === undefined || !Number.isFinite(val)) return null;
    return val * fxMult;
  };

  const tradeMarkers: TradeMarker[] = useMemo(
    () =>
      data.chartMarkers.map((m) => ({
        time: m.date,
        type: m.type,
        price: m.price,
        label: m.type === "buy" ? "Kjøp" : m.type === "sell" ? "Salg" : "Start",
      })),
    [data.chartMarkers]
  );

  const latestQuarter = useMemo(() => {
    const list = quarters.config.quarters;
    if (list.length === 0) return null;
    return [...list].sort((a, b) => b.date.localeCompare(a.date))[0] ?? null;
  }, [quarters.config.quarters]);

  const effectivePrice = quote.price ?? valuation.current_price_override ?? null;
  const computedPriceToFcf =
    effectivePrice !== null &&
    valuation.baseline.fcf_per_share !== null &&
    valuation.baseline.fcf_per_share > 0
      ? effectivePrice / valuation.baseline.fcf_per_share
      : null;

  const computedMarketCap =
    quote.marketCap ??
    (effectivePrice !== null && valuation.baseline.shares_millions !== null
      ? effectivePrice * valuation.baseline.shares_millions * 1_000_000
      : null);

  const statsColumns: StatsColumn[] = useMemo(() => {
    const fmtPx = (v: number | null | undefined) => {
      const converted = convertPrice(v);
      return converted !== null ? formatCurrency(converted, activeCurrency, 2) : "–";
    };

    const fmtMultiple = (v: number | null | undefined) =>
      v !== null && v !== undefined && Number.isFinite(v)
        ? `${formatNumber(v, 1)}x`
        : "–";

    const fmtPct = (v: number | null | undefined, signed = false) =>
      v !== null && v !== undefined && Number.isFinite(v)
        ? formatPercent(v, 1, signed)
        : "–";

    const convertedMcap = convertPrice(computedMarketCap);

    return [
      {
        sections: [
          {
            title: "Profil",
            rows: [
              {
                label: "Børsverdi",
                value: formatCompactCurrency(convertedMcap, activeCurrency),
              },
              {
                label: "Siste kurs",
                value: fmtPx(effectivePrice),
              },
              {
                label: "52u høy",
                value: fmtPx(quote.fiftyTwoWeekHigh),
              },
              {
                label: "52u lav",
                value: fmtPx(quote.fiftyTwoWeekLow),
              },
              {
                label: "Netto gjeld/aks.",
                value: fmtPx(valuation.baseline.net_debt_per_share),
              },
              {
                label: "Aksjer (mill.)",
                value:
                  valuation.baseline.shares_millions !== null
                    ? formatNumber(valuation.baseline.shares_millions, 0)
                    : "–",
              },
            ],
          },
          {
            title: "Margin & Kontantstrøm",
            rows: [
              {
                label: "Driftsmargin",
                value: fmtPct(latestQuarter?.operating_margin_pct),
              },
              {
                label: "EPS (TTM)",
                value: fmtPx(valuation.baseline.eps),
              },
              {
                label: "FCF/aksje",
                value: fmtPx(valuation.baseline.fcf_per_share),
              },
            ],
          },
        ],
      },
      {
        sections: [
          {
            title: "Verdsettelse",
            rows: [
              {
                label: "P/E (TTM)",
                value: fmtMultiple(
                  quote.peRatio ??
                    (effectivePrice && valuation.baseline.eps && valuation.baseline.eps > 0
                      ? effectivePrice / valuation.baseline.eps
                      : null)
                ),
              },
              {
                label: "Forward P/E",
                value: fmtMultiple(quote.forwardPe),
              },
              {
                label: "P/S",
                value: fmtMultiple(
                  quote.priceToSales ??
                    (effectivePrice &&
                    valuation.baseline.revenue_per_share &&
                    valuation.baseline.revenue_per_share > 0
                      ? effectivePrice / valuation.baseline.revenue_per_share
                      : null)
                ),
              },
              {
                label: "P/FCF",
                value: fmtMultiple(computedPriceToFcf),
              },
              {
                label: "Virkelig verdi",
                value: fmtPx(valuationSummary.intrinsicValue),
              },
              {
                label: "Sikkerhetsm.",
                value: fmtPct(valuationSummary.marginOfSafetyPct),
                tone:
                  valuationSummary.marginOfSafetyPct !== null
                    ? valuationSummary.marginOfSafetyPct >= 10
                      ? "positive"
                      : valuationSummary.marginOfSafetyPct < 0
                        ? "negative"
                        : "default"
                    : "muted",
              },
              {
                label: "Kjøp under",
                value: fmtPx(valuation.buy_below),
              },
              {
                label: "Selg over",
                value: fmtPx(valuation.sell_above),
              },
            ],
          },
        ],
      },
      {
        sections: [
          {
            title: "Vekst & Avkastning",
            rows: [
              {
                label: "Vektet CAGR",
                value: fmtPct(valuationSummary.weightedCagrPct, true),
                tone:
                  valuationSummary.weightedCagrPct !== null
                    ? valuationSummary.weightedCagrPct >= 12
                      ? "positive"
                      : valuationSummary.weightedCagrPct < 0
                        ? "negative"
                        : "default"
                    : "muted",
                hint: "Sannsynlighetsvektet forventet årlig avkastning kun for dette selskapet",
              },
              {
                label: "Bear CAGR",
                value: fmtPct(valuationSummary.bearCagrPct, true),
                tone:
                  valuationSummary.bearCagrPct !== null && valuationSummary.bearCagrPct < 0
                    ? "negative"
                    : "default",
              },
              {
                label: "Base CAGR",
                value: fmtPct(valuationSummary.baseCagrPct, true),
              },
              {
                label: "Bull CAGR",
                value: fmtPct(valuationSummary.bullCagrPct, true),
                tone:
                  valuationSummary.bullCagrPct !== null && valuationSummary.bullCagrPct > 0
                    ? "positive"
                    : "default",
              },
              {
                label: "Utbytteyield",
                value: fmtPct(
                  quote.dividendYieldPct ?? valuation.driver_model.scenarios.base.dividend_yield_pct
                ),
              },
              {
                label: "Omsetning YoY",
                value: fmtPct(latestQuarter?.yoy_growth_pct, true),
                tone:
                  latestQuarter?.yoy_growth_pct !== null &&
                  latestQuarter?.yoy_growth_pct !== undefined
                    ? latestQuarter.yoy_growth_pct >= 0
                      ? "positive"
                      : "negative"
                    : "muted",
              },
              {
                label: "Implisitt IRR",
                value: fmtPct(valuationSummary.dcf.impliedIrrPct),
              },
              {
                label: "Conviction",
                value: thesis.frontmatter.conviction,
                tone: thesis.frontmatter.conviction === "Høy" ? "positive" : "default",
              },
            ],
          },
        ],
      },
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    activeCurrency,
    fxMult,
    computedMarketCap,
    computedPriceToFcf,
    effectivePrice,
    latestQuarter,
    quote,
    thesis.frontmatter.conviction,
    valuation,
    valuationSummary,
  ]);

  const earningsDays = daysUntilIso(company.next_earnings_date);

  return (
    <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,46fr)_minmax(0,54fr)] gap-4 items-start">
      {/* LEFT COLUMN (Company Overview + Company Statistics à la fiscal.ai) */}
      <div className="space-y-3 min-w-0">
        <Card title="Selskapsoversikt" bodyClassName="px-4 py-3">
          <div className="space-y-2.5">
            <p className="text-[12.5px] text-secondary leading-relaxed">
              {thesis.sections.coreThesis ? (
                <InlineMarkdown text={thesis.sections.coreThesis} />
              ) : (
                `${company.name} (${company.ticker}) er notert på ${company.exchange || "børs"} innen sektoren ${company.sector || "Annet"}. Legg til kjernetese under Tese-fanen.`
              )}
            </p>

            {/* Flat hairline-divided metadata rows — zero card-in-card nesting */}
            <dl className="divide-y divide-divider text-[12px] tabular-nums-lining">
              <div className="flex items-center justify-between gap-3 py-1">
                <dt className="text-secondary">Navn</dt>
                <dd className="font-medium text-primary text-right">{company.name}</dd>
              </div>
              <div className="flex items-center justify-between gap-3 py-1">
                <dt className="text-secondary">Børs / Ticker</dt>
                <dd className="font-medium text-primary text-right">
                  {company.exchange ? `${company.exchange} · ` : ""}
                  {company.ticker}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3 py-1">
                <dt className="text-secondary">Sektor / Land</dt>
                <dd className="font-medium text-primary text-right">
                  {company.sector || "Annet"} · {company.country || "–"} ({company.currency}
                  {isForeign ? `, ${formatNumber(fxRateToNok, 2)} kr` : ""})
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3 py-1">
                <dt className="text-secondary">Neste rapportdato</dt>
                <dd className="font-medium text-primary text-right">
                  {formatShortDate(company.next_earnings_date)}
                  {earningsDays !== null && (
                    <span className="text-muted font-normal ml-1.5">
                      ({formatCountdownLabel(earningsDays)})
                    </span>
                  )}
                </dd>
              </div>
              {(company.website || company.ir_url) && (
                <div className="flex items-center justify-between gap-3 py-1">
                  <dt className="text-secondary">Nettside / IR</dt>
                  <dd className="text-right inline-flex items-center gap-3">
                    {company.website && (
                      <a
                        href={company.website}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-primary hover:text-accent-text transition-colors"
                      >
                        <span>
                          {company.website.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "")}
                        </span>
                        <ExternalLink className="h-3 w-3 text-muted" />
                      </a>
                    )}
                    {company.ir_url && (
                      <a
                        href={company.ir_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-secondary hover:text-accent-text transition-colors"
                      >
                        <span>IR</span>
                        <ExternalLink className="h-3 w-3 text-muted" />
                      </a>
                    )}
                  </dd>
                </div>
              )}
            </dl>

            {/* Holding position summary (compact 2-column hairline grid, zero nested cards) */}
            {holding && (
              <div className="pt-2 border-t border-hairline">
                <div className="flex items-center justify-between mb-1.5">
                  <h3 className="text-[11.5px] font-semibold text-primary">Din beholdning</h3>
                  <span className="text-[11.5px] text-secondary tabular-nums-lining">
                    Vekt{" "}
                    <strong className="font-medium text-primary">
                      {formatPercent(holding.weightPct, 1)}
                    </strong>{" "}
                    <span className="text-muted">/ {formatPercent(holding.targetWeightPct, 0)}</span>
                  </span>
                </div>
                <dl className="grid grid-cols-2 gap-x-5 text-[12px] tabular-nums-lining">
                  <div className="flex items-center justify-between gap-2 py-0.5 border-b border-divider">
                    <dt className="text-secondary">Antall</dt>
                    <dd className="font-medium text-primary">
                      <PrivacyValue>
                        {formatNumber(holding.shares, holding.shares % 1 === 0 ? 0 : 2)}
                      </PrivacyValue>
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2 py-0.5 border-b border-divider">
                    <dt className="text-secondary">Verdi</dt>
                    <dd className="font-medium text-primary">
                      <PrivacyValue>{formatNOK(holding.marketValueNok, 0)}</PrivacyValue>
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2 py-0.5">
                    <dt className="text-secondary">GAV</dt>
                    <dd className="font-medium text-primary">
                      {formatCurrency(holding.gavLocal, company.currency, 2)}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2 py-0.5">
                    <dt className="text-secondary">Urealisert</dt>
                    <dd className={`font-medium ${signedToneClass(holding.unrealizedGainPct)}`}>
                      <span>{formatPercent(holding.unrealizedGainPct, 1, true)}</span>
                      <span className="text-muted mx-1">·</span>
                      <PrivacyValue className="text-secondary">
                        {formatSignedNOK(holding.unrealizedGainNok, 0)}
                      </PrivacyValue>
                    </dd>
                  </div>
                </dl>
              </div>
            )}
          </div>
        </Card>

        {/* Company Statistics — 3-column StatsGrid with Local / NOK toggle matching fiscal.ai */}
        <Card
          title="Selskapsstatistikk"
          bodyClassName="px-4 py-3"
          action={
            isForeign ? (
              <div
                className="inline-flex items-center p-0.5 rounded-[5px] bg-control border border-hairline text-[11.5px] font-medium"
                role="group"
                aria-label="Valutavisning"
              >
                <button
                  type="button"
                  onClick={() => setDisplayCurrency("local")}
                  className={`px-2 py-0.5 rounded-[4px] transition-colors cursor-pointer ${
                    displayCurrency === "local"
                      ? "bg-accent text-white"
                      : "text-secondary hover:text-primary"
                  }`}
                >
                  {company.currency}
                </button>
                <button
                  type="button"
                  onClick={() => setDisplayCurrency("nok")}
                  className={`px-2 py-0.5 rounded-[4px] transition-colors cursor-pointer ${
                    displayCurrency === "nok"
                      ? "bg-accent text-white"
                      : "text-secondary hover:text-primary"
                  }`}
                >
                  NOK
                </button>
              </div>
            ) : (
              <span className="text-[11.5px] text-muted font-medium">{company.currency}</span>
            )
          }
        >
          <StatsGrid columns={statsColumns} />
        </Card>
      </div>

      {/* RIGHT COLUMN (TradingView Lightweight Charts PriceAreaChart hero) */}
      <div className="min-w-0">
        <PriceAreaChart
          ticker={formatTickerChip(company.ticker, company.exchange)}
          data={chartPoints}
          markers={tradeMarkers}
          currency={company.currency}
          height={445}
          range={chartRange}
          onRangeChange={onChartRangeChange}
          externalRangeSlicing
          onSearchClick={openCommandPalette}
        />
      </div>
    </div>
  );
}
