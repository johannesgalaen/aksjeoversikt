"use client";

import React, { useState } from "react";
import { AlertTriangle, Check, Edit3, Eye, Plus, Save } from "lucide-react";
import { Badge, Button, Card, EmptyState, formatPercent } from "@/components/ui";
import {
  InlineMarkdown,
  MarkdownContent,
  TradeModal,
  formatShortDate,
  getConvictionVariant,
} from "@/components/shared";
import { useAppState } from "@/contexts/AppStateContext";
import { useToast } from "@/contexts/ToastContext";
import type {
  CompanyDetailResponse,
  CompanyStatus,
  ConvictionLevel,
  ThesisDocument,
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

export function CompanyThesisTab({
  data,
  onThesisUpdated,
  onRefresh,
}: CompanyThesisTabProps) {
  const { bumpDataVersion } = useAppState();
  const toast = useToast();

  const { company, thesis, quote } = data;
  const [isEditing, setIsEditing] = useState(false);
  const [editorMode, setEditorMode] = useState<"write" | "preview">("write");
  const [saving, setSaving] = useState(false);
  const [isTradeOpen, setIsTradeOpen] = useState(false);

  const [conviction, setConviction] = useState<ConvictionLevel>(thesis.frontmatter.conviction);
  const [targetWeightPct, setTargetWeightPct] = useState<string>(
    String(thesis.frontmatter.target_weight_pct)
  );
  const [status, setStatus] = useState<CompanyStatus>(thesis.frontmatter.status);
  const [markdownDraft, setMarkdownDraft] = useState<string>(thesis.content);

  const ageDays = daysSince(thesis.frontmatter.last_updated);
  const isStale = ageDays !== null && ageDays > 150;

  const startEditing = () => {
    setConviction(thesis.frontmatter.conviction);
    setTargetWeightPct(String(thesis.frontmatter.target_weight_pct));
    setStatus(thesis.frontmatter.status);
    setMarkdownDraft(thesis.content);
    setEditorMode("write");
    setIsEditing(true);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const parsedTarget = Number(targetWeightPct.replace(",", "."));
      const res = await fetch(
        `/api/companies/${encodeURIComponent(company.ticker)}/thesis`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            frontmatter: {
              conviction,
              target_weight_pct: Number.isFinite(parsedTarget) ? parsedTarget : 0,
              status,
              last_updated: new Date().toISOString().slice(0, 10),
            },
            content: markdownDraft,
          }),
        }
      );

      const body = (await res.json().catch(() => ({}))) as {
        thesis?: ThesisDocument;
        error?: string;
      };

      if (!res.ok || !body.thesis) {
        toast.error("Kunne ikke lagre tese", body.error);
        return;
      }

      onThesisUpdated(body.thesis);
      setIsEditing(false);
      toast.success("Tese lagret", `${company.ticker}/thesis.md er oppdatert.`);
      bumpDataVersion();
    } catch {
      toast.error("Nettverksfeil", "Kunne ikke lagre endringer til thesis.md.");
    } finally {
      setSaving(false);
    }
  };

  const hasStructuredContent =
    Boolean(thesis.sections.coreThesis) ||
    thesis.sections.moat.length > 0 ||
    thesis.sections.catalysts.length > 0 ||
    thesis.sections.risks.length > 0 ||
    thesis.sections.killCriteria.length > 0;

  const inputClass =
    "h-8 px-2.5 rounded-[6px] bg-control border border-hairline text-[12.5px] text-primary focus:outline-none focus:border-accent tabular-nums-lining";

  return (
    <div className="space-y-4">
      {/* Top Frontmatter Bar (flat strip, no nested cards) */}
      <section className="bg-surface border border-hairline rounded-[8px] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        {!isEditing ? (
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[12.5px] tabular-nums-lining">
            <div className="flex items-center gap-2">
              <span className="text-secondary">Conviction:</span>
              <Badge variant={getConvictionVariant(thesis.frontmatter.conviction)}>
                {thesis.frontmatter.conviction}
              </Badge>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="text-secondary">Målvekt:</span>
              <span className="font-semibold text-primary">
                {formatPercent(thesis.frontmatter.target_weight_pct, 1)}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="text-secondary">Status:</span>
              <span className="font-medium text-primary">
                {thesis.frontmatter.status === "portfolio" ? "Portefølje" : "Watchlist"}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="text-secondary">Sist oppdatert:</span>
              <span className={isStale ? "text-warning font-medium" : "text-primary font-medium"}>
                {formatShortDate(thesis.frontmatter.last_updated)}
              </span>
              {isStale && (
                <span className="inline-flex items-center gap-1 text-[11.5px] text-warning">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  <span>{ageDays} d siden</span>
                </span>
              )}
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-3 text-[12px]">
            <label className="flex items-center gap-1.5 text-secondary">
              <span>Conviction</span>
              <select
                value={conviction}
                onChange={(e) => setConviction(e.target.value as ConvictionLevel)}
                className={inputClass}
              >
                <option value="Høy">Høy</option>
                <option value="Middels">Middels</option>
                <option value="Lav">Lav</option>
              </select>
            </label>

            <label className="flex items-center gap-1.5 text-secondary">
              <span>Målvekt (%)</span>
              <input
                type="number"
                step="0.5"
                min="0"
                max="100"
                value={targetWeightPct}
                onChange={(e) => setTargetWeightPct(e.target.value)}
                className={`${inputClass} w-20`}
              />
            </label>

            <label className="flex items-center gap-1.5 text-secondary">
              <span>Status</span>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as CompanyStatus)}
                className={inputClass}
              >
                <option value="portfolio">Portefølje</option>
                <option value="watchlist">Watchlist</option>
              </select>
            </label>
          </div>
        )}

        <div className="flex items-center gap-2 shrink-0">
          {!isEditing ? (
            <>
              <Button
                variant="secondary"
                size="sm"
                data-testid="edit-thesis-btn"
                leftIcon={<Edit3 className="h-3.5 w-3.5" />}
                onClick={startEditing}
              >
                Rediger tese
              </Button>
              <Button
                variant="primary"
                size="sm"
                data-testid="thesis-new-trade-btn"
                leftIcon={<Plus className="h-3.5 w-3.5" />}
                onClick={() => setIsTradeOpen(true)}
              >
                Ny handel
              </Button>
            </>
          ) : (
            <>
              <Button
                variant="ghost"
                size="sm"
                leftIcon={
                  editorMode === "write" ? (
                    <Eye className="h-3.5 w-3.5" />
                  ) : (
                    <Edit3 className="h-3.5 w-3.5" />
                  )
                }
                onClick={() =>
                  setEditorMode((m) => (m === "write" ? "preview" : "write"))
                }
              >
                {editorMode === "write" ? "Forhåndsvis" : "Rediger"}
              </Button>
              <Button variant="secondary" size="sm" onClick={() => setIsEditing(false)}>
                Avbryt
              </Button>
              <Button
                variant="primary"
                size="sm"
                data-testid="save-thesis-btn"
                loading={saving}
                leftIcon={<Save className="h-3.5 w-3.5" />}
                onClick={handleSave}
              >
                Lagre tese
              </Button>
            </>
          )}
        </div>
      </section>

      {/* Main 2-column content: Thesis (8 cols) + Decision Log (4 cols) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        <div className="xl:col-span-8 min-w-0">
          {isEditing ? (
            <Card
              title="Markdown-editor (thesis.md)"
              subtitle={`companies/${company.ticker}/thesis.md`}
            >
              {editorMode === "write" ? (
                <textarea
                  data-testid="thesis-editor-textarea"
                  value={markdownDraft}
                  onChange={(e) => setMarkdownDraft(e.target.value)}
                  rows={22}
                  className="w-full p-3 rounded-[6px] bg-canvas border border-hairline font-mono text-[12.5px] leading-relaxed text-primary focus:outline-none focus:border-accent resize-y"
                />
              ) : (
                <div className="min-h-[420px] p-3 rounded-[6px] bg-canvas border border-hairline">
                  <MarkdownContent content={markdownDraft} />
                </div>
              )}
            </Card>
          ) : (
            <Card
              title="Investeringstese"
              subtitle={`companies/${company.ticker}/thesis.md`}
            >
              {hasStructuredContent ? (
                <div className="space-y-5">
                  {/* Kjernetese */}
                  {thesis.sections.coreThesis && (
                    <div className="border-l-2 border-accent pl-3.5 py-0.5">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-muted mb-1">
                        Kjernetese
                      </div>
                      <p className="text-[13.5px] text-primary leading-relaxed font-medium">
                        <InlineMarkdown text={thesis.sections.coreThesis} />
                      </p>
                    </div>
                  )}

                  {/* Vollgrav */}
                  {thesis.sections.moat.length > 0 && (
                    <div className="pt-3 border-t border-divider">
                      <h3 className="text-[13px] font-semibold text-primary mb-2">
                        Vollgrav / konkurransefortrinn
                      </h3>
                      <ul className="space-y-1.5 pl-4 list-disc marker:text-accent">
                        {thesis.sections.moat.map((item, idx) => (
                          <li key={idx} className="text-[13px] text-secondary leading-relaxed">
                            <InlineMarkdown text={item} />
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Katalysatorer & Risikoer side-by-side */}
                  {(thesis.sections.catalysts.length > 0 || thesis.sections.risks.length > 0) && (
                    <div className="pt-3 border-t border-divider grid grid-cols-1 md:grid-cols-2 gap-5">
                      <div>
                        <h3 className="text-[13px] font-semibold text-primary mb-2">
                          Katalysatorer
                        </h3>
                        {thesis.sections.catalysts.length > 0 ? (
                          <ul className="space-y-1.5 pl-4 list-disc marker:text-accent">
                            {thesis.sections.catalysts.map((item, idx) => (
                              <li key={idx} className="text-[13px] text-secondary leading-relaxed">
                                <InlineMarkdown text={item} />
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <p className="text-[12.5px] text-muted">Ingen registrert.</p>
                        )}
                      </div>

                      <div>
                        <h3 className="text-[13px] font-semibold text-primary mb-2">Risikoer</h3>
                        {thesis.sections.risks.length > 0 ? (
                          <ul className="space-y-1.5 pl-4 list-disc marker:text-negative">
                            {thesis.sections.risks.map((item, idx) => (
                              <li key={idx} className="text-[13px] text-secondary leading-relaxed">
                                <InlineMarkdown text={item} />
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <p className="text-[12.5px] text-muted">Ingen registrert.</p>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Salgsregler / Kill criteria */}
                  {thesis.sections.killCriteria.length > 0 && (
                    <div className="pt-3 border-t border-divider">
                      <h3 className="text-[13px] font-semibold text-primary mb-2">
                        Salgsregler (Kill criteria)
                      </h3>
                      <ul className="space-y-1.5 pl-4 list-disc marker:text-warning">
                        {thesis.sections.killCriteria.map((item, idx) => (
                          <li key={idx} className="text-[13px] text-secondary leading-relaxed">
                            <InlineMarkdown text={item} />
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Lagrede nyhetsnotater */}
                  {thesis.sections.newsNotes.length > 0 && (
                    <div className="pt-3 border-t border-divider">
                      <h3 className="text-[13px] font-semibold text-primary mb-2">
                        Lagrede nyhetsnotater
                      </h3>
                      <div className="space-y-1">
                        <MarkdownContent
                          content={thesis.sections.newsNotes.map((n) => `- ${n}`).join("\n")}
                        />
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <MarkdownContent content={thesis.content} />
              )}
            </Card>
          )}
        </div>

        {/* Right Panel: Beslutningslogg */}
        <Card
          title="Beslutningslogg"
          subtitle="Auto-logges ved handel med begrunnelse"
          action={
            <Button
              size="xs"
              variant="secondary"
              leftIcon={<Plus className="h-3 w-3" />}
              onClick={() => setIsTradeOpen(true)}
            >
              Ny handel
            </Button>
          }
          className="xl:col-span-4 min-w-0"
          noPadding
        >
          {thesis.sections.decisionLog.length === 0 ? (
            <EmptyState
              icon={<Check className="h-4 w-4" />}
              title="Ingen beslutninger logget"
              description="Registrer en handel med begrunnelse for å bygge selskapets beslutningslogg automatisk."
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
