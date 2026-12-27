"use client";

import React, { useMemo, useState } from "react";
import { History, RotateCcw, Save } from "lucide-react";
import {
  Badge,
  Button,
  Card,
  Modal,
  TabPills,
  formatCurrency,
  formatNumber,
  formatPercent,
} from "@/components/ui";
import {
  cagrToneClass,
  formatShortDate,
  getModelLabel,
  getModelShortLabel,
  getTriggerMeta,
  signedToneClass,
} from "@/components/shared";
import { useAppState } from "@/contexts/AppStateContext";
import { useToast } from "@/contexts/ToastContext";
import { computeCompanyValuation, computeValuationDiff } from "@/lib/valuation";
import type {
  CompanyDetailResponse,
  DriverMetricType,
  ScenarioKey,
  ValuationComputation,
  ValuationConfig,
  ValuationHistoryEntry,
  ValuationModelType,
} from "@/lib/types";

export interface CompanyValuationTabProps {
  data: CompanyDetailResponse;
  onValuationSaved: (
    valuation: ValuationConfig,
    summary: ValuationComputation,
    valuationHistory?: ValuationHistoryEntry[],
    thesisUpdated?: boolean
  ) => void;
}

function SliderNumberInput({
  id,
  label,
  value,
  min,
  max,
  step,
  suffix = "",
  onChange,
}: {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  suffix?: string;
  onChange: (next: number) => void;
}) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2 text-[11.5px]">
        <label htmlFor={id} className="text-secondary truncate">
          {label}
        </label>
        <div className="flex items-center gap-1 shrink-0">
          <input
            id={id}
            type="number"
            step={step}
            value={Number.isFinite(value) ? value : 0}
            onChange={(e) => {
              const parsed = Number(e.target.value);
              if (Number.isFinite(parsed)) onChange(parsed);
            }}
            className="w-[68px] h-6 px-1.5 text-right rounded-[4px] bg-control border border-hairline text-[12px] text-primary tabular-nums-lining focus:outline-none focus:border-accent"
          />
          {suffix && <span className="text-[11px] text-muted w-4">{suffix}</span>}
        </div>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={Math.min(max, Math.max(min, Number.isFinite(value) ? value : min))}
        onChange={(e) => onChange(Number(e.target.value))}
        aria-label={label}
        className="w-full h-1.5 bg-control rounded-full appearance-none cursor-pointer accent-accent"
      />
    </div>
  );
}

function driverCellTone(cagr: number | null): string {
  if (cagr === null || !Number.isFinite(cagr)) return "bg-control/40 text-muted";
  if (cagr >= 15) return "bg-accent/20 text-accent-text";
  if (cagr >= 10) return "bg-accent/10 text-accent-text";
  if (cagr >= 5) return "bg-control/60 text-primary";
  if (cagr >= 0) return "bg-warning-soft text-warning";
  return "bg-negative-soft text-negative";
}

function dcfCellTone(mos: number | null): string {
  if (mos === null || !Number.isFinite(mos)) return "bg-control/40 text-muted";
  if (mos >= 20) return "bg-accent/20 text-accent-text";
  if (mos >= 8) return "bg-accent/10 text-accent-text";
  if (mos >= -5) return "bg-control/60 text-primary";
  if (mos >= -20) return "bg-warning-soft text-warning";
  return "bg-negative-soft text-negative";
}

const SCENARIO_META: Array<{ key: ScenarioKey; label: string }> = [
  { key: "bear", label: "Bear" },
  { key: "base", label: "Base" },
  { key: "bull", label: "Bull" },
];

export function CompanyValuationTab({
  data,
  onValuationSaved,
}: CompanyValuationTabProps) {
  const { bumpDataVersion } = useAppState();
  const toast = useToast();

  const { company, quote, valuationHistory } = data;
  const [draft, setDraft] = useState<ValuationConfig>(() => structuredClone(data.valuation));
  const [sensitivityView, setSensitivityView] = useState<"driver" | "dcf">(
    data.valuation.active_model === "dcf" ? "dcf" : "driver"
  );
  const [saving, setSaving] = useState(false);

  // Save dialog state (comment + optional thesis decision log entry)
  const [isSaveModalOpen, setIsSaveModalOpen] = useState(false);
  const [saveComment, setSaveComment] = useState("");
  const [logToThesis, setLogToThesis] = useState(false);

  const isDirty = useMemo(
    () => JSON.stringify(draft) !== JSON.stringify(data.valuation),
    [draft, data.valuation]
  );

  // Live field-level diff against currently persisted valuation.yaml
  const liveDiff = useMemo(
    () => computeValuationDiff(draft, data.valuation),
    [draft, data.valuation]
  );

  const latestHistoryEntry = valuationHistory[0] ?? null;

  // Live price takes priority unless user explicitly enters current_price_override
  // (matches computeCompanyValuation behavior: pass null livePrice if user modified override)
  const effectiveLivePrice =
    draft.current_price_override !== data.valuation.current_price_override &&
    draft.current_price_override !== null
      ? draft.current_price_override
      : quote.price;

  const isSavedEvaluated = data.valuationSummary.isEvaluated;

  // Compute live preview as user edits sliders; if never saved & untouched, keep honest null state
  const liveSummary = useMemo(
    () =>
      computeCompanyValuation(
        isSavedEvaluated || isDirty ? { ...draft, is_evaluated: true } : draft,
        effectiveLivePrice,
        { hasHistory: valuationHistory.length > 0 }
      ),
    [draft, effectiveLivePrice, isSavedEvaluated, isDirty, valuationHistory.length]
  );

  const isDraftPreview = !isSavedEvaluated && isDirty;
  const triggerMeta = getTriggerMeta(liveSummary.triggerStatus);

  const handleModelChange = (nextModel: ValuationModelType) => {
    setDraft((prev) => ({ ...prev, active_model: nextModel }));
    setSensitivityView(nextModel === "dcf" ? "dcf" : "driver");
  };

  const handleReset = () => {
    setDraft(structuredClone(data.valuation));
    setSensitivityView(data.valuation.active_model === "dcf" ? "dcf" : "driver");
  };

  const handleConfirmSave = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setSaving(true);
    try {
      const res = await fetch(
        `/api/companies/${encodeURIComponent(company.ticker)}/valuation`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            valuation: draft,
            comment: saveComment.trim() || undefined,
            logToThesis,
          }),
        }
      );

      const body = (await res.json().catch(() => ({}))) as {
        valuation?: ValuationConfig;
        valuationSummary?: ValuationComputation;
        valuationHistory?: ValuationHistoryEntry[];
        thesisUpdated?: boolean;
        error?: string;
      };

      if (!res.ok || !body.valuation || !body.valuationSummary) {
        toast.error("Kunne ikke lagre valuation-modell", body.error);
        return;
      }

      setDraft(structuredClone(body.valuation));
      onValuationSaved(
        body.valuation,
        body.valuationSummary,
        body.valuationHistory,
        body.thesisUpdated
      );
      setIsSaveModalOpen(false);
      setSaveComment("");
      setLogToThesis(false);
      toast.success(
        "Verdsettelsesmodell lagret",
        body.thesisUpdated
          ? `${company.ticker}/valuation.yaml, historikk og thesis.md er oppdatert.`
          : `${company.ticker}/valuation.yaml og antakelseshistorikk er oppdatert.`
      );
      bumpDataVersion();
    } catch {
      toast.error("Nettverksfeil", "Kunne ikke lagre valuation.yaml.");
    } finally {
      setSaving(false);
    }
  };

  const handleRestoreSnapshot = (entry: ValuationHistoryEntry) => {
    setDraft(structuredClone(entry.snapshot));
    setSensitivityView(entry.snapshot.active_model === "dcf" ? "dcf" : "driver");
    toast.info(
      "Snapshot lastet inn i editoren",
      `Forutsetninger fra ${formatShortDate(entry.date)} er lastet — historikken er urørt inntil du klikker «Lagre modell».`
    );
  };

  const updateBaseline = (
    field: keyof ValuationConfig["baseline"],
    raw: string
  ) => {
    const trimmed = raw.trim();
    const num = trimmed === "" ? null : Number(trimmed.replace(",", "."));
    setDraft((prev) => ({
      ...prev,
      baseline: {
        ...prev.baseline,
        [field]:
          field === "net_debt_per_share"
            ? num !== null && Number.isFinite(num)
              ? num
              : 0
            : num !== null && Number.isFinite(num)
              ? num
              : null,
      },
    }));
  };

  const updateDriverScenario = (
    scenario: ScenarioKey,
    field: keyof ValuationConfig["driver_model"]["scenarios"]["base"],
    value: number
  ) => {
    setDraft((prev) => ({
      ...prev,
      driver_model: {
        ...prev.driver_model,
        scenarios: {
          ...prev.driver_model.scenarios,
          [scenario]: {
            ...prev.driver_model.scenarios[scenario],
            [field]: value,
          },
        },
      },
    }));
  };

  const basePriceRef = liveSummary.currentPrice ?? 100;
  const targetMax = Math.max(Math.round(basePriceRef * 3), 200);
  const inputClass =
    "w-full h-8 px-2.5 rounded-[6px] bg-control border border-hairline text-[12.5px] text-primary tabular-nums-lining focus:outline-none focus:border-accent";

  return (
    <div className="space-y-4">
      {/* Calm status banner when company has never been explicitly evaluated */}
      {!isSavedEvaluated && (
        <div
          data-testid="valuation-unevaluated-banner"
          className="px-4 py-2.5 rounded-[8px] bg-surface border border-hairline flex flex-wrap items-center justify-between gap-2 text-[12.5px]"
        >
          <span className="text-secondary">
            <strong className="text-primary">Ikke vurdert ennå</strong> — juster antakelsene og lagre med kommentar for å aktivere CAGR og triggere.
          </span>
          <Badge variant={isDraftPreview ? "warning" : "neutral"}>
            {isDraftPreview ? "Utkast (ikke lagret)" : "Ikke vurdert"}
          </Badge>
        </div>
      )}

      {/* Top 6-cell KPI Strip (flat, zero card-in-card) */}
      <section className="bg-surface border border-hairline rounded-[8px] grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 divide-y md:divide-y-0 md:divide-x divide-divider tabular-nums-lining">
        <div className="px-4 py-3">
          <div className="text-[11px] font-medium text-secondary">Bear CAGR</div>
          <div
            className={`text-[18px] font-semibold mt-1 ${signedToneClass(liveSummary.bearCagrPct)}`}
          >
            {liveSummary.bearCagrPct !== null
              ? formatPercent(liveSummary.bearCagrPct, 1, true)
              : "–"}
          </div>
          <div className="text-[11px] text-muted mt-0.5">
            Vekt {formatPercent(liveSummary.normalizedProbabilities.bear * 100, 0)}
          </div>
        </div>

        <div className="px-4 py-3">
          <div className="text-[11px] font-medium text-secondary">Base CAGR</div>
          <div className="text-[18px] font-semibold text-primary mt-1">
            {liveSummary.baseCagrPct !== null
              ? formatPercent(liveSummary.baseCagrPct, 1, true)
              : "–"}
          </div>
          <div className="text-[11px] text-muted mt-0.5">
            Vekt {formatPercent(liveSummary.normalizedProbabilities.base * 100, 0)}
          </div>
        </div>

        <div className="px-4 py-3">
          <div className="flex items-center justify-between gap-1">
            <span className="text-[11px] font-medium text-secondary">
              Vektet CAGR ({company.ticker})
            </span>
            {isDraftPreview && (
              <span className="text-[10px] font-medium text-warning">Utkast</span>
            )}
          </div>
          <div
            data-testid="valuation-weighted-cagr"
            className={`text-[18px] font-semibold mt-1 ${cagrToneClass(
              liveSummary.weightedCagrPct
            )}`}
          >
            {liveSummary.weightedCagrPct !== null
              ? formatPercent(liveSummary.weightedCagrPct, 1, true)
              : "–"}
          </div>
          <div className="text-[11px] text-muted mt-0.5">
            {isSavedEvaluated || isDraftPreview
              ? `${getModelLabel(draft.active_model)} · ${draft.horizon_years} år`
              : "Ikke vurdert"}
          </div>
        </div>

        <div className="px-4 py-3">
          <div className="text-[11px] font-medium text-secondary">Bull CAGR</div>
          <div className="text-[18px] font-semibold text-accent-text mt-1">
            {liveSummary.bullCagrPct !== null
              ? formatPercent(liveSummary.bullCagrPct, 1, true)
              : "–"}
          </div>
          <div className="text-[11px] text-muted mt-0.5">
            Vekt {formatPercent(liveSummary.normalizedProbabilities.bull * 100, 0)}
          </div>
        </div>

        <div className="px-4 py-3">
          <div className="text-[11px] font-medium text-secondary">Sikkerhetsmargin (DCF)</div>
          <div
            data-testid="valuation-mos"
            className={`text-[18px] font-semibold mt-1 ${signedToneClass(
              liveSummary.marginOfSafetyPct
            )}`}
          >
            {liveSummary.marginOfSafetyPct !== null
              ? formatPercent(liveSummary.marginOfSafetyPct, 1)
              : "–"}
          </div>
          <div className="text-[11px] text-muted mt-0.5">
            Virkelig verdi:{" "}
            {liveSummary.intrinsicValue !== null
              ? formatCurrency(liveSummary.intrinsicValue, company.currency, 2)
              : "–"}
          </div>
        </div>

        <div className="px-4 py-3">
          <div className="text-[11px] font-medium text-secondary">Trigger-status</div>
          <div className="mt-1.5">
            {isSavedEvaluated || isDraftPreview ? (
              <Badge variant={triggerMeta.variant} dot>
                {triggerMeta.label}
              </Badge>
            ) : (
              <Badge variant="neutral">Ikke vurdert</Badge>
            )}
          </div>
          <div className="text-[11px] text-muted mt-1">
            {draft.buy_below !== null
              ? `Kjøp ≤ ${formatNumber(draft.buy_below, 0)}`
              : "Ingen kjøpstrigger"}
            {draft.sell_above !== null ? ` · Selg ≥ ${formatNumber(draft.sell_above, 0)}` : ""}
          </div>
        </div>
      </section>

      {/* Compact "Sist vurdert" strip */}
      {latestHistoryEntry && (
        <div
          data-testid="valuation-last-assessed"
          className="px-4 py-2 rounded-[8px] bg-surface border border-hairline flex flex-wrap items-center justify-between gap-2 text-[12px] tabular-nums-lining"
        >
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 min-w-0">
            <span className="inline-flex items-center gap-1.5 text-secondary font-medium shrink-0">
              <History className="h-3.5 w-3.5 text-muted" />
              <span>Sist vurdert {formatShortDate(latestHistoryEntry.date)}:</span>
            </span>
            <span className="text-primary">
              Kurs{" "}
              <strong>
                {latestHistoryEntry.price_at_save !== null
                  ? formatCurrency(latestHistoryEntry.price_at_save, company.currency, 2)
                  : "–"}
              </strong>
            </span>
            <span className="text-muted">·</span>
            <span className="text-primary">
              Vektet CAGR{" "}
              <strong className={cagrToneClass(latestHistoryEntry.weighted_cagr_pct)}>
                {latestHistoryEntry.weighted_cagr_pct !== null
                  ? formatPercent(latestHistoryEntry.weighted_cagr_pct, 1, true)
                  : "–"}
              </strong>
            </span>
            {latestHistoryEntry.comment && (
              <>
                <span className="text-muted">·</span>
                <span className="text-secondary truncate max-w-[460px]" title={latestHistoryEntry.comment}>
                  «{latestHistoryEntry.comment}»
                </span>
              </>
            )}
          </div>
          <span className="text-[11px] text-muted shrink-0">
            {valuationHistory.length} lagrede vurdering{valuationHistory.length === 1 ? "" : "er"}
          </span>
        </div>
      )}

      {/* Live assumption diff strip while adjusting sliders/inputs */}
      {liveDiff.length > 0 && (
        <div
          data-testid="valuation-live-diff"
          className="px-4 py-2 rounded-[8px] bg-canvas border border-accent/35 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] tabular-nums-lining"
        >
          <span className="text-[11.5px] font-semibold text-accent-text shrink-0">
            Endringer mot lagret modell ({liveDiff.length}):
          </span>
          {liveDiff.slice(0, 6).map((item) => {
            const fmtVal = (v: string | number | null) => {
              if (v === null) return "–";
              if (typeof v === "number") {
                return `${formatNumber(v, v % 1 === 0 ? 0 : 1)}${item.unit ? ` ${item.unit}` : ""}`;
              }
              return v;
            };
            return (
              <span key={item.field} className="text-secondary">
                {item.label}:{" "}
                <span className="text-muted">{fmtVal(item.previous)}</span>{" "}
                <span className="text-muted">→</span>{" "}
                <strong className="text-primary">{fmtVal(item.current)}</strong>
              </span>
            );
          })}
          {liveDiff.length > 6 && (
            <span className="text-muted">+{liveDiff.length - 6} flere</span>
          )}
        </div>
      )}

      {/* Model selector + Save bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <TabPills
          activeId={draft.active_model}
          onChange={(id) => handleModelChange(id as ValuationModelType)}
          items={[
            { id: "driver", label: "Drivermodell (Bear/Base/Bull)" },
            { id: "dcf", label: "Enkel DCF" },
            { id: "target_price", label: "Målpris" },
          ]}
        />

        <div className="flex items-center gap-2">
          {isDirty && (
            <Button
              variant="ghost"
              size="sm"
              leftIcon={<RotateCcw className="h-3.5 w-3.5" />}
              onClick={handleReset}
            >
              Tilbakestill
            </Button>
          )}
          <Button
            variant="primary"
            size="sm"
            data-testid="save-valuation-btn"
            loading={saving}
            leftIcon={<Save className="h-3.5 w-3.5" />}
            onClick={() => setIsSaveModalOpen(true)}
          >
            Lagre modell
          </Button>
        </div>
      </div>

      {/* Main 2-column grid: Controls (7 cols) + Sensitivity & Sanity-check (5 cols) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* LEFT: Interactive Model Sliders & Baseline */}
        <div className="xl:col-span-7 space-y-4 min-w-0">
          {draft.active_model === "driver" && (
            <Card
              title="Fundamental drivermodell (Bear / Base / Bull)"
              subtitle="Juster vekst, tilbakekjøp/utvanning, utbytteyield og sluttmultippel live"
              action={
                <div className="flex items-center gap-2">
                  <select
                    aria-label="Driver-metrikk"
                    value={draft.driver_model.metric}
                    onChange={(e) => {
                      const metric = e.target.value as DriverMetricType;
                      const defaultMult =
                        metric === "fcf_per_share"
                          ? "P/FCF"
                          : metric === "revenue_per_share"
                            ? "P/S"
                            : "P/E";
                      setDraft((prev) => ({
                        ...prev,
                        driver_model: {
                          ...prev.driver_model,
                          metric,
                          multiple_label: defaultMult,
                        },
                      }));
                    }}
                    className="h-7 px-2 rounded-[5px] bg-control border border-hairline text-[12px] text-primary"
                  >
                    <option value="eps">EPS</option>
                    <option value="fcf_per_share">FCF/aksje</option>
                    <option value="revenue_per_share">Omsetning/aksje</option>
                  </select>
                  <input
                    type="text"
                    aria-label="Multippel-etikett"
                    value={draft.driver_model.multiple_label}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        driver_model: {
                          ...prev.driver_model,
                          multiple_label: e.target.value,
                        },
                      }))
                    }
                    className="w-20 h-7 px-2 rounded-[5px] bg-control border border-hairline text-[12px] text-primary"
                  />
                </div>
              }
            >
              <div className="grid grid-cols-1 md:grid-cols-3 gap-5 md:divide-x md:divide-divider">
                {SCENARIO_META.map(({ key, label }, idx) => {
                  const sc = draft.driver_model.scenarios[key];
                  const res = liveSummary.driver.scenarios[key];
                  return (
                    <div
                      key={key}
                      className={`space-y-3.5 ${idx > 0 ? "md:pl-5 pt-4 md:pt-0 border-t md:border-t-0 border-divider" : ""}`}
                    >
                      <div className="flex items-center justify-between">
                        <h3 className="text-[13px] font-semibold text-primary">{label}</h3>
                        <span className="text-[11.5px] text-muted tabular-nums-lining">
                          Sannsynlighet {draft.probabilities[key]}%
                        </span>
                      </div>

                      <SliderNumberInput
                        id={`driver-${key}-cagr`}
                        label="Vekst / år"
                        value={sc.metric_cagr_pct}
                        min={-20}
                        max={40}
                        step={0.5}
                        suffix="%"
                        onChange={(v) => updateDriverScenario(key, "metric_cagr_pct", v)}
                      />

                      <SliderNumberInput
                        id={`driver-${key}-buyback`}
                        label="Tilbakekjøp"
                        value={sc.buyback_pct}
                        min={-10}
                        max={12}
                        step={0.5}
                        suffix="%"
                        onChange={(v) => updateDriverScenario(key, "buyback_pct", v)}
                      />

                      <SliderNumberInput
                        id={`driver-${key}-div`}
                        label="Utbytteyield"
                        value={sc.dividend_yield_pct}
                        min={0}
                        max={15}
                        step={0.5}
                        suffix="%"
                        onChange={(v) => updateDriverScenario(key, "dividend_yield_pct", v)}
                      />

                      <SliderNumberInput
                        id={`driver-${key}-mult`}
                        label={`Slutt ${draft.driver_model.multiple_label}`}
                        value={sc.exit_multiple}
                        min={2}
                        max={60}
                        step={0.5}
                        suffix="x"
                        onChange={(v) => updateDriverScenario(key, "exit_multiple", v)}
                      />

                      <div className="pt-2.5 border-t border-divider space-y-1 text-[12px] tabular-nums-lining">
                        <div className="flex justify-between">
                          <span className="text-secondary">Målpris ({draft.horizon_years} år)</span>
                          <span className="font-medium text-primary">
                            {res.targetPrice !== null
                              ? formatCurrency(res.targetPrice, company.currency, 2)
                              : "–"}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-secondary">Total CAGR</span>
                          <span className={`font-semibold ${cagrToneClass(res.totalCagrPct)}`}>
                            {res.totalCagrPct !== null
                              ? formatPercent(res.totalCagrPct, 1, true)
                              : "–"}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </Card>
          )}

          {draft.active_model === "dcf" && (
            <Card
              title="Enkel 2-stegs DCF-modell"
              subtitle="Diskontert fri kontantstrøm (5-års vekstfase + terminalverdi) minus netto gjeld"
            >
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="space-y-4">
                  <SliderNumberInput
                    id="dcf-fcf"
                    label={`FCF/aksje (${company.currency})`}
                    value={draft.dcf_model.fcf_per_share ?? draft.baseline.fcf_per_share ?? 0}
                    min={0}
                    max={Math.max(100, Math.round((draft.baseline.fcf_per_share ?? 20) * 3))}
                    step={0.5}
                    onChange={(v) =>
                      setDraft((prev) => ({
                        ...prev,
                        dcf_model: { ...prev.dcf_model, fcf_per_share: v },
                      }))
                    }
                  />

                  <SliderNumberInput
                    id="dcf-growth"
                    label="FCF-vekst år 1–5"
                    value={draft.dcf_model.growth_years_1_5_pct}
                    min={-15}
                    max={35}
                    step={0.5}
                    suffix="%"
                    onChange={(v) =>
                      setDraft((prev) => ({
                        ...prev,
                        dcf_model: { ...prev.dcf_model, growth_years_1_5_pct: v },
                      }))
                    }
                  />

                  <SliderNumberInput
                    id="dcf-wacc"
                    label="Avkastningskrav (WACC)"
                    value={draft.dcf_model.discount_rate_pct}
                    min={5}
                    max={20}
                    step={0.25}
                    suffix="%"
                    onChange={(v) =>
                      setDraft((prev) => ({
                        ...prev,
                        dcf_model: { ...prev.dcf_model, discount_rate_pct: v },
                      }))
                    }
                  />

                  <SliderNumberInput
                    id="dcf-term"
                    label="Terminalvekst"
                    value={draft.dcf_model.terminal_growth_pct}
                    min={-1}
                    max={5}
                    step={0.25}
                    suffix="%"
                    onChange={(v) =>
                      setDraft((prev) => ({
                        ...prev,
                        dcf_model: { ...prev.dcf_model, terminal_growth_pct: v },
                      }))
                    }
                  />

                  <SliderNumberInput
                    id="dcf-netdebt"
                    label={`Netto gjeld/aksje (${company.currency})`}
                    value={draft.dcf_model.net_debt_per_share}
                    min={-100}
                    max={200}
                    step={1}
                    onChange={(v) =>
                      setDraft((prev) => ({
                        ...prev,
                        dcf_model: { ...prev.dcf_model, net_debt_per_share: v },
                      }))
                    }
                  />
                </div>

                {/* Live DCF output breakdown */}
                <div className="md:pl-5 md:border-l md:border-divider flex flex-col justify-between space-y-4">
                  <div>
                    <h3 className="text-[12.5px] font-semibold text-primary pb-2 border-b border-hairline">
                      DCF-oppsummering per aksje
                    </h3>
                    <dl className="divide-y divide-divider text-[12.5px] tabular-nums-lining mt-1">
                      <div className="flex justify-between py-1.5">
                        <dt className="text-secondary">Nåverdi år 1–5</dt>
                        <dd className="font-medium text-primary">
                          {liveSummary.dcf.pvStage1 !== null
                            ? formatCurrency(liveSummary.dcf.pvStage1, company.currency, 2)
                            : "–"}
                        </dd>
                      </div>
                      <div className="flex justify-between py-1.5">
                        <dt className="text-secondary">Nåverdi terminalverdi</dt>
                        <dd className="font-medium text-primary">
                          {liveSummary.dcf.pvTerminal !== null
                            ? formatCurrency(liveSummary.dcf.pvTerminal, company.currency, 2)
                            : "–"}
                        </dd>
                      </div>
                      <div className="flex justify-between py-1.5">
                        <dt className="text-secondary">Enterprise Value / aksje</dt>
                        <dd className="font-medium text-primary">
                          {liveSummary.dcf.enterpriseValuePerShare !== null
                            ? formatCurrency(
                                liveSummary.dcf.enterpriseValuePerShare,
                                company.currency,
                                2
                              )
                            : "–"}
                        </dd>
                      </div>
                      <div className="flex justify-between py-1.5">
                        <dt className="text-secondary">Netto gjeld / aksje</dt>
                        <dd className="font-medium text-secondary">
                          {formatCurrency(draft.dcf_model.net_debt_per_share, company.currency, 2)}
                        </dd>
                      </div>
                      <div className="flex justify-between py-2">
                        <dt className="font-semibold text-primary">Virkelig verdi / aksje</dt>
                        <dd className="font-semibold text-accent-text">
                          {liveSummary.dcf.intrinsicValuePerShare !== null
                            ? formatCurrency(
                                liveSummary.dcf.intrinsicValuePerShare,
                                company.currency,
                                2
                              )
                            : "–"}
                        </dd>
                      </div>
                      <div className="flex justify-between py-1.5">
                        <dt className="text-secondary">Oppside mot kurs</dt>
                        <dd className={`font-medium ${signedToneClass(liveSummary.dcf.upsidePct)}`}>
                          {liveSummary.dcf.upsidePct !== null
                            ? formatPercent(liveSummary.dcf.upsidePct, 1, true)
                            : "–"}
                        </dd>
                      </div>
                      <div className="flex justify-between py-1.5">
                        <dt className="text-secondary">Sikkerhetsmargin</dt>
                        <dd
                          className={`font-semibold ${signedToneClass(
                            liveSummary.dcf.marginOfSafetyPct
                          )}`}
                        >
                          {liveSummary.dcf.marginOfSafetyPct !== null
                            ? formatPercent(liveSummary.dcf.marginOfSafetyPct, 1)
                            : "–"}
                        </dd>
                      </div>
                      <div className="flex justify-between py-1.5">
                        <dt className="text-secondary">Implisitt IRR</dt>
                        <dd className={`font-semibold ${cagrToneClass(liveSummary.dcf.impliedIrrPct)}`}>
                          {liveSummary.dcf.impliedIrrPct !== null
                            ? formatPercent(liveSummary.dcf.impliedIrrPct, 1)
                            : "–"}
                        </dd>
                      </div>
                    </dl>
                  </div>
                </div>
              </div>
            </Card>
          )}

          {draft.active_model === "target_price" && (
            <Card
              title="Enkel målpris-modell"
              subtitle={`Direkte Bear / Base / Bull målpris i ${company.currency} over ${draft.horizon_years} år inkl. forventet utbytteyield`}
            >
              <div className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-5 md:divide-x md:divide-divider">
                  {SCENARIO_META.map(({ key, label }, idx) => {
                    const tp = draft.target_price_model.scenarios[key] ?? 0;
                    const res = liveSummary.targetPrice.scenarios[key];
                    return (
                      <div
                        key={key}
                        className={`space-y-3 ${idx > 0 ? "md:pl-5 pt-4 md:pt-0 border-t md:border-t-0 border-divider" : ""}`}
                      >
                        <SliderNumberInput
                          id={`tp-${key}`}
                          label={`${label} målpris (${company.currency})`}
                          value={tp}
                          min={0}
                          max={targetMax}
                          step={1}
                          onChange={(v) =>
                            setDraft((prev) => ({
                              ...prev,
                              target_price_model: {
                                ...prev.target_price_model,
                                scenarios: {
                                  ...prev.target_price_model.scenarios,
                                  [key]: v > 0 ? v : null,
                                },
                              },
                            }))
                          }
                        />
                        <div className="pt-2 border-t border-divider space-y-1 text-[12px] tabular-nums-lining">
                          <div className="flex justify-between">
                            <span className="text-secondary">Oppside</span>
                            <span className={signedToneClass(res.upsidePct)}>
                              {res.upsidePct !== null
                                ? formatPercent(res.upsidePct, 1, true)
                                : "–"}
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-secondary">Total CAGR</span>
                            <span className={`font-semibold ${cagrToneClass(res.totalCagrPct)}`}>
                              {res.totalCagrPct !== null
                                ? formatPercent(res.totalCagrPct, 1, true)
                                : "–"}
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="pt-3 border-t border-divider max-w-xs">
                  <SliderNumberInput
                    id="tp-div-yield"
                    label="Forventet årlig utbytteyield"
                    value={draft.target_price_model.dividend_yield_pct}
                    min={0}
                    max={15}
                    step={0.25}
                    suffix="%"
                    onChange={(v) =>
                      setDraft((prev) => ({
                        ...prev,
                        target_price_model: {
                          ...prev.target_price_model,
                          dividend_yield_pct: v,
                        },
                      }))
                    }
                  />
                </div>
              </div>
            </Card>
          )}

          {/* Shared Horizon, Triggers, Probabilities & Overridable Baseline */}
          <Card
            title="Starttall, sannsynligheter & triggere"
            subtitle="Alle starttall kan overstyres manuelt og lagres i valuation.yaml"
          >
            <div className="space-y-4">
              {/* Row 1: Horizon, Price Override, Buy Below, Sell Above */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label htmlFor="val-horizon" className="block text-[11.5px] text-secondary mb-1">
                    Horisont (år)
                  </label>
                  <input
                    id="val-horizon"
                    type="number"
                    min={1}
                    max={15}
                    value={draft.horizon_years}
                    onChange={(e) => {
                      const n = Number(e.target.value);
                      if (Number.isFinite(n) && n >= 1 && n <= 15) {
                        setDraft((prev) => ({ ...prev, horizon_years: Math.round(n) }));
                      }
                    }}
                    className={inputClass}
                  />
                </div>

                <div>
                  <label htmlFor="val-price-override" className="block text-[11.5px] text-secondary mb-1">
                    Kurs-overstyring
                  </label>
                  <input
                    id="val-price-override"
                    type="number"
                    step="0.01"
                    value={draft.current_price_override ?? ""}
                    placeholder={quote.price ? String(quote.price) : "Auto"}
                    onChange={(e) => {
                      const trimmed = e.target.value.trim();
                      const n = trimmed === "" ? null : Number(trimmed);
                      setDraft((prev) => ({
                        ...prev,
                        current_price_override: n !== null && Number.isFinite(n) && n > 0 ? n : null,
                      }));
                    }}
                    className={inputClass}
                  />
                </div>

                <div>
                  <label htmlFor="val-buy-below" className="block text-[11.5px] text-secondary mb-1">
                    Kjøp under ({company.currency})
                  </label>
                  <input
                    id="val-buy-below"
                    type="number"
                    step="0.5"
                    value={draft.buy_below ?? ""}
                    placeholder="Valgfri"
                    onChange={(e) => {
                      const trimmed = e.target.value.trim();
                      const n = trimmed === "" ? null : Number(trimmed);
                      setDraft((prev) => ({
                        ...prev,
                        buy_below: n !== null && Number.isFinite(n) && n > 0 ? n : null,
                      }));
                    }}
                    className={inputClass}
                  />
                </div>

                <div>
                  <label htmlFor="val-sell-above" className="block text-[11.5px] text-secondary mb-1">
                    Selg over ({company.currency})
                  </label>
                  <input
                    id="val-sell-above"
                    type="number"
                    step="0.5"
                    value={draft.sell_above ?? ""}
                    placeholder="Valgfri"
                    onChange={(e) => {
                      const trimmed = e.target.value.trim();
                      const n = trimmed === "" ? null : Number(trimmed);
                      setDraft((prev) => ({
                        ...prev,
                        sell_above: n !== null && Number.isFinite(n) && n > 0 ? n : null,
                      }));
                    }}
                    className={inputClass}
                  />
                </div>
              </div>

              {/* Row 2: Overridable Baseline Metrics */}
              <div className="pt-3 border-t border-divider grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label htmlFor="base-eps" className="block text-[11.5px] text-secondary mb-1">
                    EPS ({company.currency})
                  </label>
                  <input
                    id="base-eps"
                    type="number"
                    step="0.1"
                    value={draft.baseline.eps ?? ""}
                    onChange={(e) => updateBaseline("eps", e.target.value)}
                    className={inputClass}
                  />
                </div>
                <div>
                  <label htmlFor="base-fcf" className="block text-[11.5px] text-secondary mb-1">
                    FCF/aksje ({company.currency})
                  </label>
                  <input
                    id="base-fcf"
                    type="number"
                    step="0.1"
                    value={draft.baseline.fcf_per_share ?? ""}
                    onChange={(e) => updateBaseline("fcf_per_share", e.target.value)}
                    className={inputClass}
                  />
                </div>
                <div>
                  <label htmlFor="base-rev" className="block text-[11.5px] text-secondary mb-1">
                    Omsetning/aksje
                  </label>
                  <input
                    id="base-rev"
                    type="number"
                    step="0.1"
                    value={draft.baseline.revenue_per_share ?? ""}
                    onChange={(e) => updateBaseline("revenue_per_share", e.target.value)}
                    className={inputClass}
                  />
                </div>
                <div>
                  <label htmlFor="base-nd" className="block text-[11.5px] text-secondary mb-1">
                    Netto gjeld/aksje
                  </label>
                  <input
                    id="base-nd"
                    type="number"
                    step="0.5"
                    value={draft.baseline.net_debt_per_share}
                    onChange={(e) => updateBaseline("net_debt_per_share", e.target.value)}
                    className={inputClass}
                  />
                </div>
              </div>

              {/* Row 3: Scenario Probabilities */}
              <div className="pt-3 border-t border-divider grid grid-cols-3 gap-3">
                {SCENARIO_META.map(({ key, label }) => (
                  <div key={key}>
                    <label
                      htmlFor={`prob-${key}`}
                      className="block text-[11.5px] text-secondary mb-1"
                    >
                      Sannsynlighet {label} (%)
                    </label>
                    <input
                      id={`prob-${key}`}
                      type="number"
                      min={0}
                      max={100}
                      step={5}
                      value={draft.probabilities[key]}
                      onChange={(e) => {
                        const n = Number(e.target.value);
                        if (Number.isFinite(n) && n >= 0 && n <= 100) {
                          setDraft((prev) => ({
                            ...prev,
                            probabilities: { ...prev.probabilities, [key]: n },
                          }));
                        }
                      }}
                      className={inputClass}
                    />
                  </div>
                ))}
              </div>
            </div>
          </Card>
        </div>

        {/* RIGHT: 5×5 Sensitivity Table & 3-Model Sanity Check */}
        <div className="xl:col-span-5 space-y-4 min-w-0">
          <Card
            title="Sensitivitet (5×5)"
            subtitle={
              sensitivityView === "driver"
                ? `${liveSummary.driverSensitivity.rowLabel} × ${liveSummary.driverSensitivity.colLabel}`
                : `${liveSummary.dcfSensitivity.rowLabel} × ${liveSummary.dcfSensitivity.colLabel}`
            }
            action={
              <TabPills
                size="sm"
                activeId={sensitivityView}
                onChange={(id) => setSensitivityView(id as "driver" | "dcf")}
                items={[
                  { id: "driver", label: "Driver" },
                  { id: "dcf", label: "DCF" },
                ]}
              />
            }
          >
            {sensitivityView === "driver" ? (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-[12px] tabular-nums-lining">
                  <thead>
                    <tr className="text-secondary text-[11px]">
                      <th className="py-1.5 px-2 text-left font-medium border-b border-hairline">
                        Vekst \ Mult.
                      </th>
                      {liveSummary.driverSensitivity.cols.map((colVal, idx) => (
                        <th
                          key={idx}
                          className="py-1.5 px-2 text-center font-medium border-b border-hairline"
                        >
                          {formatNumber(colVal, 1)}x
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {liveSummary.driverSensitivity.cells.map((rowCells, rIdx) => (
                      <tr key={rIdx}>
                        <th className="py-1.5 px-2 text-left font-medium text-secondary text-[11.5px] border-r border-hairline whitespace-nowrap">
                          {formatPercent(liveSummary.driverSensitivity.rows[rIdx], 1, true)}
                        </th>
                        {rowCells.map((cell, cIdx) => (
                          <td key={cIdx} className="p-1">
                            <div
                              title={
                                cell.targetPrice !== null
                                  ? `Målpris: ${formatCurrency(cell.targetPrice, company.currency, 1)}`
                                  : undefined
                              }
                              className={[
                                "rounded-[4px] py-1.5 px-1 text-center font-medium transition-colors",
                                driverCellTone(cell.totalCagrPct),
                                cell.isBaseCell ? "ring-1 ring-primary/60 font-semibold" : "",
                              ].join(" ")}
                            >
                              {cell.totalCagrPct !== null
                                ? formatPercent(cell.totalCagrPct, 1, true)
                                : "–"}
                            </div>
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="text-[11px] text-muted mt-2">
                  Viser total årlig avkastning (Base-scenario CAGR %) inkl. utbytte og tilbakekjøp.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-[12px] tabular-nums-lining">
                  <thead>
                    <tr className="text-secondary text-[11px]">
                      <th className="py-1.5 px-2 text-left font-medium border-b border-hairline">
                        WACC \ Term.
                      </th>
                      {liveSummary.dcfSensitivity.cols.map((colVal, idx) => (
                        <th
                          key={idx}
                          className="py-1.5 px-2 text-center font-medium border-b border-hairline"
                        >
                          {formatPercent(colVal, 1)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {liveSummary.dcfSensitivity.cells.map((rowCells, rIdx) => (
                      <tr key={rIdx}>
                        <th className="py-1.5 px-2 text-left font-medium text-secondary text-[11.5px] border-r border-hairline whitespace-nowrap">
                          {formatPercent(liveSummary.dcfSensitivity.rows[rIdx], 1)}
                        </th>
                        {rowCells.map((cell, cIdx) => (
                          <td key={cIdx} className="p-1">
                            <div
                              title={
                                cell.marginOfSafetyPct !== null
                                  ? `Sikkerhetsmargin: ${formatPercent(cell.marginOfSafetyPct, 1)}`
                                  : undefined
                              }
                              className={[
                                "rounded-[4px] py-1.5 px-1 text-center font-medium transition-colors",
                                dcfCellTone(cell.marginOfSafetyPct),
                                cell.isBaseCell ? "ring-1 ring-primary/60 font-semibold" : "",
                              ].join(" ")}
                            >
                              {cell.intrinsicValue !== null
                                ? formatNumber(cell.intrinsicValue, 0)
                                : "–"}
                            </div>
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="text-[11px] text-muted mt-2">
                  Viser virkelig verdi per aksje ({company.currency}), fargekodet etter sikkerhetsmargin %.
                </p>
              </div>
            )}
          </Card>

          {/* 3-Model Sanity Check */}
          <Card
            title="Sammenligning av alle 3 modeller"
            subtitle="Sanity-check på tvers av verdsettelsesmetoder"
            noPadding
          >
            <table className="w-full border-collapse text-[12.5px] tabular-nums-lining">
              <thead>
                <tr className="border-b border-hairline text-secondary text-[11.5px]">
                  <th className="px-3 py-2 text-left font-medium">Modell</th>
                  <th className="px-3 py-2 text-right font-medium">Verdi / Mål</th>
                  <th className="px-3 py-2 text-right font-medium">CAGR / IRR</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-divider">
                {(
                  [
                    {
                      id: "driver" as const,
                      label: "Drivermodell",
                      val: liveSummary.driver.weightedTargetPrice,
                      rate: liveSummary.driver.weightedCagrPct,
                    },
                    {
                      id: "dcf" as const,
                      label: "Enkel DCF",
                      val: liveSummary.dcf.intrinsicValuePerShare,
                      rate: liveSummary.dcf.impliedIrrPct,
                    },
                    {
                      id: "target_price" as const,
                      label: "Målpris",
                      val: liveSummary.targetPrice.weightedTargetPrice,
                      rate: liveSummary.targetPrice.weightedCagrPct,
                    },
                  ] as const
                ).map((m) => {
                  const isActive = draft.active_model === m.id;
                  return (
                    <tr
                      key={m.id}
                      onClick={() => handleModelChange(m.id)}
                      className={`cursor-pointer transition-colors ${
                        isActive ? "bg-control-active/60" : "hover:bg-hover"
                      }`}
                    >
                      <td className="px-3 py-2.5 font-medium text-primary">
                        <span className="inline-flex items-center gap-1.5">
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${
                              isActive ? "bg-accent" : "bg-transparent"
                            }`}
                          />
                          <span>{m.label}</span>
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-right text-primary">
                        {m.val !== null ? formatCurrency(m.val, company.currency, 2) : "–"}
                      </td>
                      <td className={`px-3 py-2.5 text-right font-semibold ${cagrToneClass(m.rate)}`}>
                        {m.rate !== null ? formatPercent(m.rate, 1, true) : "–"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Card>
        </div>
      </div>

      {/* Antakelseshistorikk & Snapshots (valuation-history.yaml) */}
      <Card
        title="Antakelseshistorikk"
        subtitle="Alle lagrede vurderinger i valuation-history.yaml — klikk «Gjenopprett» for å sammenligne eller laste inn i editoren"
        action={<Badge variant="neutral">{valuationHistory.length}</Badge>}
        noPadding
      >
        {valuationHistory.length === 0 ? (
          <div className="px-4 py-6 text-center text-[12.5px] text-secondary">
            Ingen historiske vurderinger lagret ennå. Klikk «Lagre modell» for å opprette første snapshot.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-[12.5px] tabular-nums-lining">
              <thead>
                <tr className="border-b border-hairline text-secondary text-[11.5px]">
                  <th className="px-3 py-2 text-left font-medium">Dato</th>
                  <th className="px-3 py-2 text-left font-medium">Modell</th>
                  <th className="px-3 py-2 text-right font-medium">Kurs da</th>
                  <th className="px-3 py-2 text-right font-medium">Kurs nå</th>
                  <th className="px-3 py-2 text-right font-medium">Vektet CAGR</th>
                  <th className="px-3 py-2 text-right font-medium">Sikkerhetsm.</th>
                  <th className="px-3 py-2 text-left font-medium">Kommentar</th>
                  <th className="px-3 py-2 text-right font-medium">Handling</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-divider">
                {valuationHistory.map((entry) => {
                  const priceNow = liveSummary.currentPrice;
                  const priceChangePct =
                    entry.price_at_save && priceNow && entry.price_at_save > 0
                      ? ((priceNow - entry.price_at_save) / entry.price_at_save) * 100
                      : null;
                  return (
                    <tr key={entry.id} className="hover:bg-hover/60 transition-colors">
                      <td className="px-3 py-2.5 text-secondary whitespace-nowrap">
                        {formatShortDate(entry.date)}
                      </td>
                      <td className="px-3 py-2.5 text-primary whitespace-nowrap">
                        {getModelShortLabel(entry.active_model)}
                      </td>
                      <td className="px-3 py-2.5 text-right text-secondary whitespace-nowrap">
                        {entry.price_at_save !== null
                          ? formatCurrency(entry.price_at_save, company.currency, 2)
                          : "–"}
                      </td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap">
                        <span className="text-primary">
                          {priceNow !== null
                            ? formatCurrency(priceNow, company.currency, 2)
                            : "–"}
                        </span>
                        {priceChangePct !== null && (
                          <span className={`ml-1.5 text-[11px] ${signedToneClass(priceChangePct)}`}>
                            ({formatPercent(priceChangePct, 1, true)})
                          </span>
                        )}
                      </td>
                      <td
                        className={`px-3 py-2.5 text-right font-semibold whitespace-nowrap ${cagrToneClass(
                          entry.weighted_cagr_pct
                        )}`}
                      >
                        {entry.weighted_cagr_pct !== null
                          ? formatPercent(entry.weighted_cagr_pct, 1, true)
                          : "–"}
                      </td>
                      <td
                        className={`px-3 py-2.5 text-right whitespace-nowrap ${signedToneClass(
                          entry.margin_of_safety_pct
                        )}`}
                      >
                        {entry.margin_of_safety_pct !== null
                          ? formatPercent(entry.margin_of_safety_pct, 1)
                          : "–"}
                      </td>
                      <td className="px-3 py-2.5">
                        <span
                          className="block truncate max-w-[300px] text-secondary"
                          title={entry.comment || undefined}
                        >
                          {entry.comment || <span className="text-muted">–</span>}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap">
                        <Button
                          size="xs"
                          variant="secondary"
                          data-testid={`restore-snapshot-${entry.id}`}
                          onClick={() => handleRestoreSnapshot(entry)}
                        >
                          Gjenopprett
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Save Model Modal with Comment + Optional Thesis Log */}
      <Modal
        open={isSaveModalOpen}
        onClose={() => setIsSaveModalOpen(false)}
        title={`Lagre verdsettelsesmodell — ${company.ticker}`}
        subtitle="Oppdaterer valuation.yaml og oppretter et nytt historisk snapshot i valuation-history.yaml"
        size="md"
      >
        {isSaveModalOpen && (
          <form onSubmit={handleConfirmSave} className="space-y-4">
            <div className="rounded-[6px] bg-canvas border border-hairline px-3 py-2.5 grid grid-cols-3 gap-3 text-[12px] tabular-nums-lining">
              <div>
                <div className="text-secondary">Aktiv modell</div>
                <div className="font-semibold text-primary mt-0.5">
                  {getModelLabel(draft.active_model)}
                </div>
              </div>
              <div>
                <div className="text-secondary">Vektet CAGR</div>
                <div className={`font-semibold mt-0.5 ${cagrToneClass(liveSummary.weightedCagrPct)}`}>
                  {liveSummary.weightedCagrPct !== null
                    ? formatPercent(liveSummary.weightedCagrPct, 1, true)
                    : "–"}
                </div>
              </div>
              <div>
                <div className="text-secondary">Sikkerhetsmargin</div>
                <div className={`font-semibold mt-0.5 ${signedToneClass(liveSummary.marginOfSafetyPct)}`}>
                  {liveSummary.marginOfSafetyPct !== null
                    ? formatPercent(liveSummary.marginOfSafetyPct, 1)
                    : "–"}
                </div>
              </div>
            </div>

            {liveDiff.length > 0 && (
              <div className="space-y-1">
                <div className="text-[11.5px] font-medium text-secondary">
                  Endrede forutsetninger ({liveDiff.length})
                </div>
                <ul className="max-h-[120px] overflow-y-auto rounded-[6px] bg-control/50 border border-hairline px-3 py-2 space-y-1 text-[11.5px] tabular-nums-lining">
                  {liveDiff.map((item) => (
                    <li key={item.field} className="flex justify-between gap-2">
                      <span className="text-secondary">{item.label}</span>
                      <span className="text-primary">
                        {item.previous ?? "–"} → <strong>{item.current ?? "–"}</strong>
                        {item.unit ? ` ${item.unit}` : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div>
              <label
                htmlFor="val-save-comment"
                className="block text-[11.5px] font-medium text-secondary mb-1"
              >
                Kommentar / begrunnelse
              </label>
              <input
                id="val-save-comment"
                data-testid="valuation-save-comment"
                type="text"
                value={saveComment}
                onChange={(e) => setSaveComment(e.target.value)}
                placeholder="f.eks. Justert opp vekstantakelse etter sterk Q3-rapport"
                autoFocus
                className="w-full h-9 px-2.5 rounded-[6px] bg-control border border-hairline text-[13px] text-primary placeholder:text-muted focus:outline-none focus:border-accent"
              />
            </div>

            <label className="inline-flex items-center gap-2 text-[12.5px] text-secondary cursor-pointer select-none">
              <input
                type="checkbox"
                data-testid="valuation-log-to-thesis"
                checked={logToThesis}
                onChange={(e) => setLogToThesis(e.target.checked)}
                className="rounded accent-accent"
              />
              <span>Logg kort sammendrag i thesis.md (Beslutningslogg)</span>
            </label>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-divider">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setIsSaveModalOpen(false)}
              >
                Avbryt
              </Button>
              <Button
                type="submit"
                variant="primary"
                data-testid="confirm-save-valuation-btn"
                loading={saving}
                leftIcon={<Save className="h-3.5 w-3.5" />}
              >
                Lagre vurdering
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
