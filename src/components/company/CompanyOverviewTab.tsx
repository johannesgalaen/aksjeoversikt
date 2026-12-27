"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { ExternalLink, SlidersHorizontal } from "lucide-react";
import {
  Button,
  Card,
  Modal,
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
  getDividendFrequencyLabel,
  signedToneClass,
} from "@/components/shared";
import { useAppState } from "@/contexts/AppStateContext";
import { useToast } from "@/contexts/ToastContext";
import type {
  CompanyDetailResponse,
  CompanyDividendsConfig,
  DividendFrequency,
  DividendStockSummary,
} from "@/lib/types";

export interface CompanyOverviewTabProps {
  data: CompanyDetailResponse;
  chartPoints: PricePoint[];
  chartRange: TimeRange;
  onChartRangeChange: (nextRange: TimeRange) => void;
  isChartLoading?: boolean;
  isChartUnavailable?: boolean;
  onFixTicker?: () => void;
  onDividendsUpdated?: (
    config: CompanyDividendsConfig,
    summary: DividendStockSummary | null
  ) => void;
}

function DividendOverrideForm({
  ticker,
  currency,
  initialConfig,
  summary,
  onClose,
  onSaved,
}: {
  ticker: string;
  currency: string;
  initialConfig: CompanyDividendsConfig | null;
  summary: DividendStockSummary | null;
  onClose: () => void;
  onSaved: (config: CompanyDividendsConfig, summary: DividendStockSummary | null) => void;
}) {
  const { bumpDataVersion } = useAppState();
  const toast = useToast();

  const [wht, setWht] = useState(
    initialConfig?.withholding_tax_pct !== null &&
      initialConfig?.withholding_tax_pct !== undefined
      ? String(initialConfig.withholding_tax_pct)
      : ""
  );
  const initialManualFreq =
    initialConfig?.frequency_source === "manual" && Boolean(initialConfig.frequency);
  const [frequency, setFrequency] = useState<DividendFrequency>(
    initialManualFreq && initialConfig?.frequency
      ? initialConfig.frequency
      : (summary?.frequency ?? "annual")
  );
  const [frequencyIsManual, setFrequencyIsManual] = useState<boolean>(initialManualFreq);
  const [annualDps, setAnnualDps] = useState(
    initialConfig?.annual_ordinary_dps_override !== null &&
      initialConfig?.annual_ordinary_dps_override !== undefined
      ? String(initialConfig.annual_ordinary_dps_override)
      : ""
  );
  const [nextExDate, setNextExDate] = useState(initialConfig?.next_ex_date_override ?? "");
  const [nextPayDate, setNextPayDate] = useState(initialConfig?.next_pay_date_override ?? "");
  const [nextDps, setNextDps] = useState(
    initialConfig?.next_dps_override !== null && initialConfig?.next_dps_override !== undefined
      ? String(initialConfig.next_dps_override)
      : ""
  );
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const parseOpt = (val: string): number | null => {
    const t = val.trim();
    if (!t) return null;
    const n = Number(t.replace(",", "."));
    return Number.isFinite(n) ? n : null;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErrorMsg(null);
    try {
      const res = await fetch(
        `/api/companies/${encodeURIComponent(ticker)}/dividends`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            currency,
            withholding_tax_pct: parseOpt(wht),
            frequency: frequencyIsManual ? frequency : null,
            frequency_source: frequencyIsManual ? "manual" : "auto",
            annual_ordinary_dps_override: parseOpt(annualDps),
            next_ex_date_override: nextExDate.trim() || null,
            next_pay_date_override: nextPayDate.trim() || null,
            next_dps_override: parseOpt(nextDps),
          }),
        }
      );

      const body = (await res.json().catch(() => ({}))) as {
        dividendsConfig?: CompanyDividendsConfig;
        dividendSummary?: DividendStockSummary | null;
        error?: string;
      };

      if (!res.ok || !body.dividendsConfig) {
        setErrorMsg(body.error ?? "Kunne ikke lagre utbytte-overstyring.");
        return;
      }

      toast.success("Utbyttedata oppdatert", `${ticker}/dividends.yaml er lagret.`);
      onSaved(body.dividendsConfig, body.dividendSummary ?? null);
      bumpDataVersion();
      onClose();
    } catch {
      setErrorMsg("Nettverksfeil ved lagring av dividends.yaml.");
    } finally {
      setSaving(false);
    }
  };

  const inputClass =
    "w-full h-9 px-2.5 rounded-[6px] bg-control border border-hairline text-[13px] text-primary placeholder:text-muted focus:outline-none focus:border-accent tabular-nums-lining";
  const labelClass = "block text-[11.5px] font-medium text-secondary mb-1";

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label htmlFor="div-wht" className={labelClass}>
            Kildeskatt (%) — la stå tom for land-standard
          </label>
          <input
            id="div-wht"
            type="number"
            step="0.5"
            min="0"
            max="50"
            value={wht}
            onChange={(e) => setWht(e.target.value)}
            placeholder={summary ? `Standard: ${summary.withholdingTaxPct}%` : "Auto"}
            className={inputClass}
          />
        </div>
        <div>
          <div className="flex items-center justify-between gap-2 mb-1">
            <label htmlFor="div-freq" className="text-[11.5px] font-medium text-secondary">
              Utbetalingsfrekvens{" "}
              <span className="text-muted font-normal">
                ({frequencyIsManual ? "manuelt overstyrt" : "auto-detektert"})
              </span>
            </label>
            {frequencyIsManual && summary && (
              <button
                type="button"
                onClick={() => {
                  setFrequency(summary.frequency);
                  setFrequencyIsManual(false);
                }}
                className="text-[11px] text-accent-text hover:underline cursor-pointer"
              >
                Bruk auto
              </button>
            )}
          </div>
          <select
            id="div-freq"
            value={frequency}
            onChange={(e) => {
              setFrequency(e.target.value as DividendFrequency);
              setFrequencyIsManual(true);
            }}
            className={inputClass}
          >
            <option value="annual">Årlig</option>
            <option value="semi_annual">Halvårlig</option>
            <option value="quarterly">Kvartalsvis</option>
            <option value="monthly">Månedlig</option>
            <option value="irregular">Uregelmessig</option>
          </select>
        </div>

        <div>
          <label htmlFor="div-annual-dps" className={labelClass}>
            Ordinært årsutbytte / aksje ({currency})
          </label>
          <input
            id="div-annual-dps"
            type="number"
            step="any"
            min="0"
            value={annualDps}
            onChange={(e) => setAnnualDps(e.target.value)}
            placeholder="Auto fra markedsdata"
            className={inputClass}
          />
        </div>
        <div>
          <label htmlFor="div-next-dps" className={labelClass}>
            Neste utbytte / aksje ({currency})
          </label>
          <input
            id="div-next-dps"
            type="number"
            step="any"
            min="0"
            value={nextDps}
            onChange={(e) => setNextDps(e.target.value)}
            placeholder="Valgfri overstyring"
            className={inputClass}
          />
        </div>

        <div>
          <label htmlFor="div-next-ex" className={labelClass}>
            Neste ex-dato (overstyring)
          </label>
          <input
            id="div-next-ex"
            type="date"
            value={nextExDate}
            onChange={(e) => setNextExDate(e.target.value)}
            className={inputClass}
          />
        </div>
        <div>
          <label htmlFor="div-next-pay" className={labelClass}>
            Neste utbetalingsdato (overstyring)
          </label>
          <input
            id="div-next-pay"
            type="date"
            value={nextPayDate}
            onChange={(e) => setNextPayDate(e.target.value)}
            className={inputClass}
          />
        </div>
      </div>

      {errorMsg && (
        <div className="px-3 py-2 rounded-[6px] bg-negative-soft border border-negative/30 text-[12px] text-negative">
          {errorMsg}
        </div>
      )}

      <div className="flex items-center justify-end gap-2 pt-2 border-t border-divider">
        <Button type="button" variant="secondary" onClick={onClose}>
          Avbryt
        </Button>
        <Button type="submit" variant="primary" loading={saving}>
          Lagre overstyring
        </Button>
      </div>
    </form>
  );
}

export function CompanyOverviewTab({
  data,
  chartPoints,
  chartRange,
  onChartRangeChange,
  isChartLoading = false,
  isChartUnavailable = false,
  onFixTicker,
  onDividendsUpdated,
}: CompanyOverviewTabProps) {
  const { openCommandPalette } = useAppState();
  const {
    company,
    quote,
    fxRateToNok,
    holding,
    thesis,
    valuation,
    valuationSummary,
    quarters,
    dividendsConfig,
    dividendSummary,
  } = data;

  const isForeign = company.currency.toUpperCase() !== "NOK";
  const [displayCurrency, setDisplayCurrency] = useState<"local" | "nok">("local");
  const [isDivOverrideOpen, setIsDivOverrideOpen] = useState(false);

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
    const evaluated = valuationSummary.isEvaluated && company.asset_type !== "index_fund";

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
                value: evaluated ? fmtPx(valuationSummary.intrinsicValue) : "–",
                tone: evaluated ? "default" : "muted",
              },
              {
                label: "Sikkerhetsm.",
                value: evaluated ? fmtPct(valuationSummary.marginOfSafetyPct) : "–",
                tone:
                  evaluated && valuationSummary.marginOfSafetyPct !== null
                    ? valuationSummary.marginOfSafetyPct >= 10
                      ? "positive"
                      : valuationSummary.marginOfSafetyPct < 0
                        ? "negative"
                        : "default"
                    : "muted",
              },
              {
                label: "Kjøp under",
                value: evaluated ? fmtPx(valuation.buy_below) : "–",
                tone: evaluated ? "default" : "muted",
              },
              {
                label: "Selg over",
                value: evaluated ? fmtPx(valuation.sell_above) : "–",
                tone: evaluated ? "default" : "muted",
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
                value: evaluated ? fmtPct(valuationSummary.weightedCagrPct, true) : "Ikke vurdert",
                tone:
                  evaluated && valuationSummary.weightedCagrPct !== null
                    ? valuationSummary.weightedCagrPct >= 12
                      ? "positive"
                      : valuationSummary.weightedCagrPct < 0
                        ? "negative"
                        : "default"
                    : "muted",
                hint: evaluated
                  ? "Sannsynlighetsvektet forventet årlig avkastning kun for dette selskapet"
                  : "Lagre en verdsettelsesmodell under Valuation-fanen for å beregne CAGR",
              },
              {
                label: "Bear CAGR",
                value: evaluated ? fmtPct(valuationSummary.bearCagrPct, true) : "–",
                tone:
                  evaluated &&
                  valuationSummary.bearCagrPct !== null &&
                  valuationSummary.bearCagrPct < 0
                    ? "negative"
                    : evaluated
                      ? "default"
                      : "muted",
              },
              {
                label: "Base CAGR",
                value: evaluated ? fmtPct(valuationSummary.baseCagrPct, true) : "–",
                tone: evaluated ? "default" : "muted",
              },
              {
                label: "Bull CAGR",
                value: evaluated ? fmtPct(valuationSummary.bullCagrPct, true) : "–",
                tone:
                  evaluated &&
                  valuationSummary.bullCagrPct !== null &&
                  valuationSummary.bullCagrPct > 0
                    ? "positive"
                    : evaluated
                      ? "default"
                      : "muted",
              },
              {
                label: "Utbytteyield",
                value: fmtPct(
                  dividendSummary?.currentYieldGrossPct ??
                    quote.dividendYieldPct ??
                    (evaluated ? valuation.driver_model.scenarios.base.dividend_yield_pct : null)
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
                value: evaluated ? fmtPct(valuationSummary.dcf.impliedIrrPct) : "–",
                tone: evaluated ? "default" : "muted",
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
    dividendSummary,
    effectivePrice,
    latestQuarter,
    quote,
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
                    </strong>
                  </span>
                </div>
                <dl className="grid grid-cols-2 gap-x-5 text-[12px] tabular-nums-lining">
                  <div className="flex items-center justify-between gap-2 py-0.5 border-b border-divider">
                    <dt className="text-secondary">Antall</dt>
                    <dd className="font-medium text-primary">
                      <PrivacyValue>
                        {formatNumber(holding.shares, holding.shares % 1 === 0 ? 0 : 4)}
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

                {/* FX decomposition for foreign currencies (Kurs + Valuta = Total NOK gain) */}
                {isForeign && (
                  <div
                    data-testid="holding-fx-breakdown"
                    className="mt-1.5 pt-1.5 border-t border-divider flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-[11px] text-secondary tabular-nums-lining"
                  >
                    <span>
                      Kurs:{" "}
                      <span className={signedToneClass(holding.unrealizedPriceGainNok)}>
                        <PrivacyValue>{formatSignedNOK(holding.unrealizedPriceGainNok, 0)}</PrivacyValue>
                      </span>{" "}
                      <span className="text-muted">
                        ({formatPercent(holding.unrealizedLocalGainPct, 1, true)})
                      </span>
                      <span className="text-muted mx-1.5">·</span>
                      Valuta:{" "}
                      <span className={signedToneClass(holding.unrealizedFxGainNok)}>
                        <PrivacyValue>{formatSignedNOK(holding.unrealizedFxGainNok, 0)}</PrivacyValue>
                      </span>{" "}
                      <span className="text-muted">
                        ({formatPercent(holding.unrealizedFxGainPct, 1, true)})
                      </span>
                    </span>
                    {Math.abs(holding.dailyFxEffectNok) >= 1 && (
                      <span className="text-muted">
                        I dag FX:{" "}
                        <span className={signedToneClass(holding.dailyFxEffectNok)}>
                          <PrivacyValue>{formatSignedNOK(holding.dailyFxEffectNok, 0)}</PrivacyValue>
                        </span>
                      </span>
                    )}
                  </div>
                )}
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

      {/* RIGHT COLUMN (TradingView Lightweight Charts PriceAreaChart hero + Compact Dividend Block) */}
      <div className="space-y-3 min-w-0">
        <PriceAreaChart
          ticker={formatTickerChip(company.ticker, company.exchange)}
          data={chartPoints}
          markers={tradeMarkers}
          currency={company.currency}
          height={420}
          range={chartRange}
          onRangeChange={onChartRangeChange}
          externalRangeSlicing
          isLoading={isChartLoading}
          isUnavailable={isChartUnavailable}
          unavailableMessage={`Fant ingen ekte kurshistorikk for «${company.ticker}». Kontroller om ticker-symbolet er riktig på Yahoo Finance.`}
          onFixTicker={onFixTicker}
          onSearchClick={openCommandPalette}
        />

        {/* Compact Company Dividend Summary & Override Block */}
        {dividendSummary && (
          <Card
            title="Utbytte"
            subtitle={
              dividendSummary.withholdingTaxSource === "override"
                ? `Kildeskatt ${formatPercent(dividendSummary.withholdingTaxPct, 0)} (overstyrt)`
                : `Kildeskatt ${formatPercent(dividendSummary.withholdingTaxPct, 0)} (land-standard)`
            }
            action={
              <div className="flex items-center gap-2">
                <Link
                  href="/dividends"
                  className="text-[11.5px] font-medium text-secondary hover:text-primary transition-colors"
                >
                  Utbytteside →
                </Link>
                <Button
                  size="xs"
                  variant="secondary"
                  data-testid="dividend-override-btn"
                  leftIcon={<SlidersHorizontal className="h-3 w-3" />}
                  onClick={() => setIsDivOverrideOpen(true)}
                >
                  Overstyr
                </Button>
              </div>
            }
            bodyClassName="px-4 py-3"
          >
            <dl className="grid grid-cols-2 sm:grid-cols-3 gap-x-5 gap-y-2 text-[12px] tabular-nums-lining">
              <div className="flex items-center justify-between gap-2 py-1 border-b border-divider">
                <dt className="text-secondary">Direkteavk. (netto)</dt>
                <dd className="font-medium text-primary">
                  {dividendSummary.currentYieldNetPct !== null
                    ? formatPercent(dividendSummary.currentYieldNetPct, 2)
                    : "–"}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2 py-1 border-b border-divider">
                <dt className="text-secondary">Yield on Cost</dt>
                <dd className="font-medium text-accent-text">
                  {dividendSummary.yieldOnCostNetPct !== null
                    ? formatPercent(dividendSummary.yieldOnCostNetPct, 2)
                    : "–"}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2 py-1 border-b border-divider">
                <dt className="text-secondary">Payout EPS / FCF</dt>
                <dd className="font-medium text-primary">
                  {dividendSummary.payoutRatioEpsPct !== null
                    ? formatPercent(dividendSummary.payoutRatioEpsPct, 0)
                    : "–"}{" "}
                  <span className="text-muted">/</span>{" "}
                  {dividendSummary.payoutRatioFcfPct !== null
                    ? formatPercent(dividendSummary.payoutRatioFcfPct, 0)
                    : "–"}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2 py-1">
                <dt className="text-secondary">Frekvens</dt>
                <dd className="font-medium text-primary">
                  {getDividendFrequencyLabel(dividendSummary.frequency)}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2 py-1">
                <dt className="text-secondary">Projisert / år (netto)</dt>
                <dd className="font-medium text-primary">
                  <PrivacyValue>{formatNOK(dividendSummary.projectedAnnualNetNok, 0)}</PrivacyValue>
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2 py-1">
                <dt className="text-secondary">Neste ex-dato</dt>
                <dd className="font-medium text-primary text-right">
                  {dividendSummary.nextExDate ? (
                    <span className="inline-flex items-center justify-end gap-1 flex-wrap">
                      <span>{formatShortDate(dividendSummary.nextExDate)}</span>
                      {dividendSummary.nextIsEstimated && (
                        <span
                          title="Estimert fremtidig dato basert på utbyttehistorikk"
                          className="px-1 py-px rounded-[4px] bg-control border border-hairline text-[10px] font-medium text-muted leading-tight"
                        >
                          Est.
                        </span>
                      )}
                      {dividendSummary.nextDps !== null && (
                        <span className="text-muted font-normal">
                          ({formatNumber(dividendSummary.nextDps, 2)})
                        </span>
                      )}
                    </span>
                  ) : (
                    <span className="text-muted">–</span>
                  )}
                </dd>
              </div>
            </dl>
          </Card>
        )}
      </div>

      <Modal
        open={isDivOverrideOpen}
        onClose={() => setIsDivOverrideOpen(false)}
        title={`Overstyr utbyttedata — ${company.ticker}`}
        subtitle={`Lagres i companies/${company.ticker}/dividends.yaml`}
        size="md"
      >
        {isDivOverrideOpen && (
          <DividendOverrideForm
            ticker={company.ticker}
            currency={company.currency}
            initialConfig={dividendsConfig}
            summary={dividendSummary}
            onClose={() => setIsDivOverrideOpen(false)}
            onSaved={(cfg, sum) => onDividendsUpdated?.(cfg, sum)}
          />
        )}
      </Modal>
    </div>
  );
}
