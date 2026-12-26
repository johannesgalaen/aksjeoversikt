"use client";

import React, { useMemo, useState } from "react";
import { Check, Edit3, ExternalLink, FileText, Plus, Save } from "lucide-react";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Modal,
  formatNumber,
  formatPercent,
} from "@/components/ui";
import { QuarterlyBarChart, type QuarterlyBarDatum } from "@/components/charts";
import {
  MarkdownContent,
  formatQuarterMillions,
  formatShortDate,
  getThesisImpactVariant,
  signedToneClass,
} from "@/components/shared";
import { useAppState } from "@/contexts/AppStateContext";
import { useToast } from "@/contexts/ToastContext";
import type {
  CompanyDetailResponse,
  CompanyQuartersFile,
  QuarterMetricEntry,
  QuarterNote,
  ThesisImpact,
} from "@/lib/types";

export interface CompanyQuartersTabProps {
  data: CompanyDetailResponse;
  onQuartersUpdated: (config: CompanyQuartersFile, updatedNote?: QuarterNote | null) => void;
}

function AddQuarterForm({
  ticker,
  currency,
  customKpis,
  onClose,
  onSaved,
}: {
  ticker: string;
  currency: string;
  customKpis: CompanyQuartersFile["custom_kpis"];
  onClose: () => void;
  onSaved: (config: CompanyQuartersFile, note: QuarterNote | null) => void;
}) {
  const { bumpDataVersion } = useAppState();
  const toast = useToast();

  const [period, setPeriod] = useState("");
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [revenue, setRevenue] = useState("");
  const [yoyGrowth, setYoyGrowth] = useState("");
  const [opMargin, setOpMargin] = useState("");
  const [eps, setEps] = useState("");
  const [fcf, setFcf] = useState("");
  const [thesisImpact, setThesisImpact] = useState<ThesisImpact>("Uendret");
  const [reviewed, setReviewed] = useState(true);
  const [pdfUrl, setPdfUrl] = useState("");
  const [noteContent, setNoteContent] = useState("");
  const [kpiValues, setKpiValues] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const parseOptNum = (val: string): number | null => {
    const t = val.trim();
    if (!t) return null;
    const n = Number(t.replace(",", "."));
    return Number.isFinite(n) ? n : null;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanPeriod = period.trim().toUpperCase();
    if (!cleanPeriod) {
      setErrorMsg("Periode er påkrevd (f.eks. 2026-Q4).");
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    try {
      const kpisPayload: Record<string, number | string | null> = {};
      for (const def of customKpis) {
        const raw = kpiValues[def.key]?.trim();
        if (raw) {
          const num = Number(raw.replace(",", "."));
          kpisPayload[def.key] = Number.isFinite(num) ? num : raw;
        }
      }

      const res = await fetch(
        `/api/companies/${encodeURIComponent(ticker)}/quarters`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            period: cleanPeriod,
            date,
            revenue: parseOptNum(revenue),
            yoy_growth_pct: parseOptNum(yoyGrowth),
            operating_margin_pct: parseOptNum(opMargin),
            eps: parseOptNum(eps),
            fcf: parseOptNum(fcf),
            reviewed,
            thesis_impact: thesisImpact,
            kpis: kpisPayload,
            pdf_url: pdfUrl.trim() || undefined,
            noteContent: noteContent.trim() || undefined,
          }),
        }
      );

      const body = (await res.json().catch(() => ({}))) as {
        metrics?: CompanyQuartersFile;
        note?: QuarterNote | null;
        error?: string;
      };

      if (!res.ok || !body.metrics) {
        setErrorMsg(body.error ?? "Kunne ikke lagre kvartal.");
        return;
      }

      toast.success("Kvartal lagret", `${ticker} ${cleanPeriod} er lagt til.`);
      onSaved(body.metrics, body.note ?? null);
      bumpDataVersion();
      onClose();
    } catch {
      setErrorMsg("Nettverksfeil ved lagring av kvartal.");
    } finally {
      setSubmitting(false);
    }
  };

  const inputClass =
    "w-full h-9 px-2.5 rounded-[6px] bg-control border border-hairline text-[13px] text-primary placeholder:text-muted focus:outline-none focus:border-accent tabular-nums-lining";
  const labelClass = "block text-[11.5px] font-medium text-secondary mb-1";

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>
          <label htmlFor="q-period" className={labelClass}>
            Periode (f.eks. 2026-Q4)
          </label>
          <input
            id="q-period"
            type="text"
            value={period}
            onChange={(e) => setPeriod(e.target.value)}
            placeholder="2026-Q4"
            required
            className={inputClass}
          />
        </div>
        <div>
          <label htmlFor="q-date" className={labelClass}>
            Rapportdato
          </label>
          <input
            id="q-date"
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            required
            className={inputClass}
          />
        </div>
        <div>
          <label htmlFor="q-impact" className={labelClass}>
            Tese-sjekk
          </label>
          <select
            id="q-impact"
            value={thesisImpact}
            onChange={(e) => setThesisImpact(e.target.value as ThesisImpact)}
            className={inputClass}
          >
            <option value="Styrket">Styrket</option>
            <option value="Uendret">Uendret</option>
            <option value="Svekket">Svekket</option>
          </select>
        </div>

        <div>
          <label htmlFor="q-rev" className={labelClass}>
            Omsetning (mill. {currency})
          </label>
          <input
            id="q-rev"
            type="number"
            step="any"
            value={revenue}
            onChange={(e) => setRevenue(e.target.value)}
            placeholder="f.eks. 29500"
            className={inputClass}
          />
        </div>
        <div>
          <label htmlFor="q-yoy" className={labelClass}>
            Omsetning YoY (%)
          </label>
          <input
            id="q-yoy"
            type="number"
            step="0.1"
            value={yoyGrowth}
            onChange={(e) => setYoyGrowth(e.target.value)}
            placeholder="f.eks. 8.5"
            className={inputClass}
          />
        </div>
        <div>
          <label htmlFor="q-margin" className={labelClass}>
            Driftsmargin (%)
          </label>
          <input
            id="q-margin"
            type="number"
            step="0.1"
            value={opMargin}
            onChange={(e) => setOpMargin(e.target.value)}
            placeholder="f.eks. 28.4"
            className={inputClass}
          />
        </div>

        <div>
          <label htmlFor="q-eps" className={labelClass}>
            EPS ({currency})
          </label>
          <input
            id="q-eps"
            type="number"
            step="any"
            value={eps}
            onChange={(e) => setEps(e.target.value)}
            className={inputClass}
          />
        </div>
        <div>
          <label htmlFor="q-fcf" className={labelClass}>
            FCF (mill. {currency})
          </label>
          <input
            id="q-fcf"
            type="number"
            step="any"
            value={fcf}
            onChange={(e) => setFcf(e.target.value)}
            className={inputClass}
          />
        </div>
        <div>
          <label htmlFor="q-pdf" className={labelClass}>
            Lenke til rapport-PDF (valgfri)
          </label>
          <input
            id="q-pdf"
            type="url"
            value={pdfUrl}
            onChange={(e) => setPdfUrl(e.target.value)}
            placeholder="https://..."
            className={inputClass}
          />
        </div>
      </div>

      {customKpis.length > 0 && (
        <div className="pt-2 border-t border-divider grid grid-cols-1 sm:grid-cols-2 gap-3">
          {customKpis.map((def) => (
            <div key={def.key}>
              <label htmlFor={`q-kpi-${def.key}`} className={labelClass}>
                {def.label}
              </label>
              <input
                id={`q-kpi-${def.key}`}
                type="text"
                value={kpiValues[def.key] ?? ""}
                onChange={(e) =>
                  setKpiValues((prev) => ({ ...prev, [def.key]: e.target.value }))
                }
                className={inputClass}
              />
            </div>
          ))}
        </div>
      )}

      <div>
        <label htmlFor="q-note" className={labelClass}>
          Kvartalsnotat (Markdown, valgfritt)
        </label>
        <textarea
          id="q-note"
          rows={5}
          value={noteContent}
          onChange={(e) => setNoteContent(e.target.value)}
          placeholder={"## Hovedpunkter\n- ...\n\n## Guiding vs. faktisk\n- ..."}
          className="w-full px-2.5 py-2 rounded-[6px] bg-control border border-hairline font-mono text-[12px] text-primary placeholder:text-muted focus:outline-none focus:border-accent resize-y"
        />
      </div>

      <label className="inline-flex items-center gap-2 text-[12.5px] text-secondary cursor-pointer select-none">
        <input
          type="checkbox"
          checked={reviewed}
          onChange={(e) => setReviewed(e.target.checked)}
          className="rounded accent-accent"
        />
        <span>Marker som gjennomgått</span>
      </label>

      {errorMsg && (
        <div className="px-3 py-2 rounded-[6px] bg-negative-soft border border-negative/30 text-[12px] text-negative">
          {errorMsg}
        </div>
      )}

      <div className="flex items-center justify-end gap-2 pt-2 border-t border-divider">
        <Button type="button" variant="secondary" onClick={onClose}>
          Avbryt
        </Button>
        <Button type="submit" variant="primary" loading={submitting}>
          Lagre kvartal
        </Button>
      </div>
    </form>
  );
}

export function CompanyQuartersTab({
  data,
  onQuartersUpdated,
}: CompanyQuartersTabProps) {
  const { bumpDataVersion } = useAppState();
  const toast = useToast();

  const { company, quarters } = data;
  const { config, notes } = quarters;

  const sortedAsc = useMemo(
    () => [...config.quarters].sort((a, b) => a.date.localeCompare(b.date)),
    [config.quarters]
  );
  const sortedDesc = useMemo(() => [...sortedAsc].reverse(), [sortedAsc]);

  const [thirdMetric, setThirdMetric] = useState<"fcf" | "eps">("fcf");
  const [selectedPeriod, setSelectedPeriod] = useState<string | null>(
    sortedDesc[0]?.period ?? null
  );
  const [togglingPeriod, setTogglingPeriod] = useState<string | null>(null);
  const [isAddOpen, setIsAddOpen] = useState(false);

  // Note editor state
  const [editingNote, setEditingNote] = useState(false);
  const [noteDraft, setNoteDraft] = useState("");
  const [impactDraft, setImpactDraft] = useState<ThesisImpact>("Uendret");
  const [pdfDraft, setPdfDraft] = useState("");
  const [savingNote, setSavingNote] = useState(false);

  const activePeriod =
    selectedPeriod && sortedDesc.some((q) => q.period === selectedPeriod)
      ? selectedPeriod
      : sortedDesc[0]?.period ?? null;

  const activeQuarter: QuarterMetricEntry | null =
    sortedDesc.find((q) => q.period === activePeriod) ?? null;
  const activeNote: QuarterNote | null = activePeriod ? notes[activePeriod] ?? null : null;

  // Scale millions to billions (mrd.) when values >= 1000 so Y-axis and tooltip match the table 1:1
  const revenueInBillions = useMemo(() => {
    const vals = sortedAsc
      .map((q) => (q.revenue !== null ? Math.abs(q.revenue) : 0));
    return Math.max(0, ...vals) >= 1000;
  }, [sortedAsc]);

  const fcfInBillions = useMemo(() => {
    const vals = sortedAsc
      .map((q) => (q.fcf !== null ? Math.abs(q.fcf) : 0));
    return Math.max(0, ...vals) >= 1000;
  }, [sortedAsc]);

  const revenueData: QuarterlyBarDatum[] = useMemo(
    () =>
      sortedAsc.map((q) => ({
        period: q.period,
        value:
          q.revenue !== null
            ? revenueInBillions
              ? Number((q.revenue / 1000).toFixed(2))
              : q.revenue
            : null,
        yoyPct: q.yoy_growth_pct,
      })),
    [sortedAsc, revenueInBillions]
  );

  const marginData: QuarterlyBarDatum[] = useMemo(
    () =>
      sortedAsc.map((q) => ({
        period: q.period,
        value: q.operating_margin_pct,
      })),
    [sortedAsc]
  );

  const thirdData: QuarterlyBarDatum[] = useMemo(
    () =>
      sortedAsc.map((q) => ({
        period: q.period,
        value:
          thirdMetric === "fcf"
            ? q.fcf !== null
              ? fcfInBillions
                ? Number((q.fcf / 1000).toFixed(2))
                : q.fcf
              : null
            : q.eps,
      })),
    [sortedAsc, thirdMetric, fcfInBillions]
  );

  const handleToggleReviewed = async (q: QuarterMetricEntry) => {
    setTogglingPeriod(q.period);
    const nextReviewed = !q.reviewed;
    try {
      const res = await fetch(
        `/api/companies/${encodeURIComponent(company.ticker)}/quarters`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            period: q.period,
            reviewed: nextReviewed,
          }),
        }
      );

      const body = (await res.json().catch(() => ({}))) as {
        metrics?: CompanyQuartersFile;
        note?: QuarterNote | null;
        error?: string;
      };

      if (!res.ok || !body.metrics) {
        toast.error("Kunne ikke oppdatere status", body.error);
        return;
      }

      onQuartersUpdated(body.metrics, body.note ?? null);
      toast.success(
        nextReviewed ? "Markert som gjennomgått" : "Markert som ulest",
        `${company.ticker} ${q.period}`
      );
      bumpDataVersion();
    } catch {
      toast.error("Nettverksfeil", "Kunne ikke lagre gjennomgått-status.");
    } finally {
      setTogglingPeriod(null);
    }
  };

  const openNoteEditor = () => {
    if (!activeQuarter) return;
    setNoteDraft(
      activeNote?.content ??
        `# ${company.ticker} – ${activeQuarter.period} kvartalsnotat\n\n## Hovedpunkter\n- \n\n## Guiding vs. faktisk\n- \n\n## Tese-sjekk: ${activeQuarter.thesis_impact}\n`
    );
    setImpactDraft(activeNote?.frontmatter.thesis_impact ?? activeQuarter.thesis_impact);
    setPdfDraft(activeNote?.frontmatter.pdf_url ?? "");
    setEditingNote(true);
  };

  const handleSaveNote = async () => {
    if (!activeQuarter) return;
    setSavingNote(true);
    try {
      const res = await fetch(
        `/api/companies/${encodeURIComponent(company.ticker)}/quarters`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            period: activeQuarter.period,
            thesis_impact: impactDraft,
            pdf_url: pdfDraft.trim(),
            noteContent: noteDraft,
          }),
        }
      );

      const body = (await res.json().catch(() => ({}))) as {
        metrics?: CompanyQuartersFile;
        note?: QuarterNote | null;
        error?: string;
      };

      if (!res.ok || !body.metrics) {
        toast.error("Kunne ikke lagre kvartalsnotat", body.error);
        return;
      }

      onQuartersUpdated(body.metrics, body.note ?? null);
      setEditingNote(false);
      toast.success(
        "Kvartalsnotat lagret",
        `quarters/${activeQuarter.period}.md er oppdatert.`
      );
      bumpDataVersion();
    } catch {
      toast.error("Nettverksfeil", "Kunne ikke lagre kvartalsnotat.");
    } finally {
      setSavingNote(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Row 1: 3 Interactive Recharts Quarterly Bar Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Card
          title={`Omsetning (${revenueInBillions ? "mrd." : "mill."} ${config.currency})`}
          subtitle="Kvartalsvis utvikling"
        >
          <QuarterlyBarChart
            data={revenueData}
            label="Omsetning"
            height={195}
            formatValue={(v) =>
              revenueInBillions
                ? `${formatNumber(v, 1)} mrd. ${config.currency}`
                : `${formatNumber(v, 0)} mill. ${config.currency}`
            }
          />
        </Card>

        <Card title="Driftsmargin (%)" subtitle="Lønnsomhet per kvartal">
          <QuarterlyBarChart
            data={marginData}
            label="Driftsmargin"
            unit="%"
            height={195}
          />
        </Card>

        <Card
          title={
            thirdMetric === "fcf"
              ? `Fri kontantstrøm (${fcfInBillions ? "mrd." : "mill."} ${config.currency})`
              : `EPS (${config.currency})`
          }
          subtitle="Kontantgenerering / inntjening"
          action={
            <div className="inline-flex items-center p-0.5 rounded-[5px] bg-control border border-hairline text-[11px] font-medium">
              <button
                type="button"
                onClick={() => setThirdMetric("fcf")}
                className={`px-2 py-0.5 rounded-[4px] cursor-pointer transition-colors ${
                  thirdMetric === "fcf"
                    ? "bg-accent text-white"
                    : "text-secondary hover:text-primary"
                }`}
              >
                FCF
              </button>
              <button
                type="button"
                onClick={() => setThirdMetric("eps")}
                className={`px-2 py-0.5 rounded-[4px] cursor-pointer transition-colors ${
                  thirdMetric === "eps"
                    ? "bg-accent text-white"
                    : "text-secondary hover:text-primary"
                }`}
              >
                EPS
              </button>
            </div>
          }
        >
          <QuarterlyBarChart
            data={thirdData}
            label={thirdMetric === "fcf" ? "FCF" : "EPS"}
            height={195}
            formatValue={(v) =>
              thirdMetric === "fcf"
                ? fcfInBillions
                  ? `${formatNumber(v, 1)} mrd. ${config.currency}`
                  : `${formatNumber(v, 0)} mill. ${config.currency}`
                : `${formatNumber(v, 2)} ${config.currency}`
            }
          />
        </Card>
      </div>

      {/* Row 2: Quarters Table including custom_kpis */}
      <Card
        title="Kvartalstall & KPI-er"
        subtitle="Klikk en rad for å åpne eller redigere kvartalsnotatet nedenfor"
        action={
          <Button
            variant="primary"
            size="sm"
            data-testid="add-quarter-btn"
            leftIcon={<Plus className="h-3.5 w-3.5" />}
            onClick={() => setIsAddOpen(true)}
          >
            Legg til kvartal
          </Button>
        }
        noPadding
      >
        {sortedDesc.length === 0 ? (
          <EmptyState
            icon={<FileText className="h-5 w-5" />}
            title="Ingen kvartalsrapporter registrert ennå"
            description="Legg til første kvartalsrapport for å følge omsetning, marginer, KPI-er og tese-sjekk."
            action={
              <Button variant="primary" size="sm" onClick={() => setIsAddOpen(true)}>
                Legg til kvartal
              </Button>
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-[12.5px] tabular-nums-lining">
              <thead>
                <tr className="border-b border-hairline text-secondary text-[11.5px]">
                  <th className="px-3 py-2 text-left font-medium">Periode</th>
                  <th className="px-3 py-2 text-left font-medium">Dato</th>
                  <th className="px-3 py-2 text-right font-medium">Omsetning</th>
                  <th className="px-3 py-2 text-right font-medium">YoY %</th>
                  <th className="px-3 py-2 text-right font-medium">Driftsm.</th>
                  <th className="px-3 py-2 text-right font-medium">EPS</th>
                  <th className="px-3 py-2 text-right font-medium">FCF</th>
                  {config.custom_kpis.map((kpi) => (
                    <th key={kpi.key} className="px-3 py-2 text-right font-medium whitespace-nowrap">
                      {kpi.label}
                    </th>
                  ))}
                  <th className="px-3 py-2 text-center font-medium">Tese-sjekk</th>
                  <th className="px-3 py-2 text-right font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-divider">
                {sortedDesc.map((q) => {
                  const isSelected = q.period === activePeriod;
                  return (
                    <tr
                      key={q.period}
                      onClick={() => {
                        setSelectedPeriod(q.period);
                        setEditingNote(false);
                      }}
                      className={`cursor-pointer transition-colors ${
                        isSelected ? "bg-control-active/70" : "hover:bg-hover"
                      }`}
                    >
                      <td className="px-3 py-2.5 font-semibold text-primary whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5">
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${
                              isSelected ? "bg-accent" : "bg-transparent"
                            }`}
                          />
                          <span>{q.period}</span>
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-secondary whitespace-nowrap">
                        {formatShortDate(q.date)}
                      </td>
                      <td className="px-3 py-2.5 text-right text-primary whitespace-nowrap">
                        {formatQuarterMillions(q.revenue)}
                      </td>
                      <td
                        className={`px-3 py-2.5 text-right font-medium whitespace-nowrap ${signedToneClass(
                          q.yoy_growth_pct
                        )}`}
                      >
                        {q.yoy_growth_pct !== null
                          ? formatPercent(q.yoy_growth_pct, 1, true)
                          : "–"}
                      </td>
                      <td className="px-3 py-2.5 text-right text-primary whitespace-nowrap">
                        {q.operating_margin_pct !== null
                          ? formatPercent(q.operating_margin_pct, 1)
                          : "–"}
                      </td>
                      <td className="px-3 py-2.5 text-right text-primary whitespace-nowrap">
                        {q.eps !== null ? formatNumber(q.eps, 2) : "–"}
                      </td>
                      <td className="px-3 py-2.5 text-right text-primary whitespace-nowrap">
                        {formatQuarterMillions(q.fcf)}
                      </td>
                      {config.custom_kpis.map((kpi) => {
                        const rawVal = q.kpis[kpi.key];
                        return (
                          <td
                            key={kpi.key}
                            className="px-3 py-2.5 text-right text-primary whitespace-nowrap"
                          >
                            {typeof rawVal === "number"
                              ? formatNumber(rawVal, rawVal % 1 === 0 ? 0 : 1)
                              : rawVal ?? "–"}
                          </td>
                        );
                      })}
                      <td className="px-3 py-2.5 text-center whitespace-nowrap">
                        <Badge variant={getThesisImpactVariant(q.thesis_impact)}>
                          {q.thesis_impact}
                        </Badge>
                      </td>
                      <td
                        className="px-3 py-2.5 text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <Button
                          size="xs"
                          variant={q.reviewed ? "secondary" : "primary"}
                          loading={togglingPeriod === q.period}
                          data-testid={`quarter-review-${q.period}`}
                          leftIcon={
                            q.reviewed ? (
                              <Check className="h-3 w-3 text-accent-text" />
                            ) : undefined
                          }
                          onClick={() => handleToggleReviewed(q)}
                        >
                          {q.reviewed ? "Gjennomgått" : "Marker lest"}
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

      {/* Row 3: Selected Quarter Note Viewer / Live Editor */}
      {activeQuarter && (
        <Card
          title={`Kvartalsnotat — ${activeQuarter.period}`}
          subtitle={`quarters/${activeQuarter.period}.md · Rapportdato ${formatShortDate(activeQuarter.date)}`}
          action={
            <div className="flex items-center gap-2">
              {!editingNote && activeNote?.frontmatter.pdf_url && (
                <a
                  href={activeNote.frontmatter.pdf_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-[6px] bg-control hover:bg-control-active border border-hairline text-[12px] font-medium text-primary transition-colors"
                >
                  <span>Rapport-PDF</span>
                  <ExternalLink className="h-3 w-3 text-muted" />
                </a>
              )}
              {!editingNote ? (
                <Button
                  size="sm"
                  variant="secondary"
                  leftIcon={<Edit3 className="h-3.5 w-3.5" />}
                  onClick={openNoteEditor}
                >
                  {activeNote ? "Rediger notat" : "Skriv notat"}
                </Button>
              ) : (
                <>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => setEditingNote(false)}
                  >
                    Avbryt
                  </Button>
                  <Button
                    size="sm"
                    variant="primary"
                    loading={savingNote}
                    leftIcon={<Save className="h-3.5 w-3.5" />}
                    onClick={handleSaveNote}
                  >
                    Lagre notat
                  </Button>
                </>
              )}
            </div>
          }
        >
          {editingNote ? (
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label
                    htmlFor="edit-note-impact"
                    className="block text-[11.5px] font-medium text-secondary mb-1"
                  >
                    Tese-sjekk
                  </label>
                  <select
                    id="edit-note-impact"
                    value={impactDraft}
                    onChange={(e) => setImpactDraft(e.target.value as ThesisImpact)}
                    className="w-full h-8 px-2.5 rounded-[6px] bg-control border border-hairline text-[12.5px] text-primary"
                  >
                    <option value="Styrket">Styrket</option>
                    <option value="Uendret">Uendret</option>
                    <option value="Svekket">Svekket</option>
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label
                    htmlFor="edit-note-pdf"
                    className="block text-[11.5px] font-medium text-secondary mb-1"
                  >
                    Lenke til rapport-PDF / Investor Relations
                  </label>
                  <input
                    id="edit-note-pdf"
                    type="url"
                    value={pdfDraft}
                    onChange={(e) => setPdfDraft(e.target.value)}
                    placeholder="https://..."
                    className="w-full h-8 px-2.5 rounded-[6px] bg-control border border-hairline text-[12.5px] text-primary"
                  />
                </div>
              </div>
              <textarea
                rows={12}
                value={noteDraft}
                onChange={(e) => setNoteDraft(e.target.value)}
                className="w-full p-3 rounded-[6px] bg-canvas border border-hairline font-mono text-[12.5px] leading-relaxed text-primary focus:outline-none focus:border-accent resize-y"
              />
            </div>
          ) : activeNote ? (
            <article className="max-w-3xl">
              <MarkdownContent content={activeNote.content} />
            </article>
          ) : (
            <EmptyState
              icon={<FileText className="h-4 w-4" />}
              title={`Ingen kvartalsnotat for ${activeQuarter.period} ennå`}
              description="Oppsummer hovedpunkter, guiding vs. faktisk og tese-sjekk for dette kvartalet."
              action={
                <Button size="sm" variant="secondary" onClick={openNoteEditor}>
                  Opprett kvartalsnotat
                </Button>
              }
            />
          )}
        </Card>
      )}

      {/* Add Quarter Modal */}
      <Modal
        open={isAddOpen}
        onClose={() => setIsAddOpen(false)}
        title={`Legg til kvartal — ${company.ticker}`}
        subtitle="Lagres direkte til quarters/metrics.yaml og valgfritt quarters/<PERIODE>.md"
        size="lg"
      >
        {isAddOpen && (
          <AddQuarterForm
            ticker={company.ticker}
            currency={config.currency}
            customKpis={config.custom_kpis}
            onClose={() => setIsAddOpen(false)}
            onSaved={(metrics, note) => {
              onQuartersUpdated(metrics, note);
              if (metrics.quarters.length > 0) {
                const newest = [...metrics.quarters].sort((a, b) =>
                  b.date.localeCompare(a.date)
                )[0];
                if (newest) setSelectedPeriod(newest.period);
              }
            }}
          />
        )}
      </Modal>
    </div>
  );
}
