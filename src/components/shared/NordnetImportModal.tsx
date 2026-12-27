"use client";

import React, { useMemo, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Loader2, RefreshCw, Search, Upload } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { formatCurrency, formatNOK, formatNumber } from "@/components/ui/PrivacyValue";
import { useAppState } from "@/contexts/AppStateContext";
import { useToast } from "@/contexts/ToastContext";
import {
  formatShortDate,
  getTransactionTypeLabel,
  getTransactionTypeVariant,
} from "./formatters";
import type {
  Account,
  AssetType,
  CompanySearchResult,
  NordnetImportPreview,
  ParsedNordnetRow,
} from "@/lib/types";

export interface NordnetImportModalProps {
  open: boolean;
  onClose: () => void;
  accounts: Account[];
  onSuccess?: () => void;
}

interface EditableRowOverride {
  ticker: string;
  assetType: AssetType;
  sharesText: string;
  editedTicker?: boolean;
}

function NordnetImportInner({
  onClose,
  accounts,
  onSuccess,
}: Omit<NordnetImportModalProps, "open">) {
  const { bumpDataVersion } = useAppState();
  const toast = useToast();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const defaultInvAcc =
    accounts.find((a) => a.category === "investment")?.id ?? accounts[0]?.id ?? "";

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [csvText, setCsvText] = useState("");
  const [defaultAccountId, setDefaultAccountId] = useState(defaultInvAcc);
  const [preview, setPreview] = useState<NordnetImportPreview | null>(null);
  const [rowEdits, setRowEdits] = useState<Record<number, EditableRowOverride>>({});
  const [selectedRows, setSelectedRows] = useState<Record<number, boolean>>({});
  const [lookupRowNum, setLookupRowNum] = useState<number | null>(null);
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupHits, setLookupHits] = useState<CompanySearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    setSelectedFile(file);
    setErrorMsg(null);
    setPreview(null);
    setRowEdits({});
    setSelectedRows({});
    setLookupRowNum(null);
  };

  const getRowOverride = (row: ParsedNordnetRow): EditableRowOverride => {
    return (
      rowEdits[row.rowNumber] ?? {
        ticker: row.transaction.ticker,
        assetType: row.assetType ?? "equity",
        sharesText: String(row.transaction.shares),
      }
    );
  };

  const updateRowOverride = (row: ParsedNordnetRow, patch: Partial<EditableRowOverride>) => {
    setRowEdits((prev) => {
      const current = prev[row.rowNumber] ?? {
        ticker: row.transaction.ticker,
        assetType: row.assetType ?? "equity",
        sharesText: String(row.transaction.shares),
      };
      return {
        ...prev,
        [row.rowNumber]: { ...current, ...patch },
      };
    });
  };

  const handleRowSearch = async (row: ParsedNordnetRow) => {
    const ov = getRowOverride(row);
    const query = (
      ov.ticker && ov.ticker !== "UNKNOWN" ? ov.ticker : row.rawSecurity || row.isin
    ).trim();
    if (!query) return;
    setLookupRowNum(row.rowNumber);
    setLookupLoading(true);
    setLookupHits([]);
    try {
      const q = row.isin || row.rawSecurity || query;
      const res = await fetch(`/api/companies/search?q=${encodeURIComponent(q)}`);
      if (!res.ok) return;
      const payload = (await res.json()) as { results?: CompanySearchResult[] };
      let hits = Array.isArray(payload.results) ? payload.results.slice(0, 6) : [];
      if (hits.length === 0 && query !== q) {
        const res2 = await fetch(`/api/companies/search?q=${encodeURIComponent(query)}`);
        if (res2.ok) {
          const payload2 = (await res2.json()) as { results?: CompanySearchResult[] };
          hits = Array.isArray(payload2.results) ? payload2.results.slice(0, 6) : [];
        }
      }
      setLookupHits(hits);
    } catch {
      setLookupHits([]);
    } finally {
      setLookupLoading(false);
    }
  };

  const handlePreview = async () => {
    if (!selectedFile && !csvText.trim()) {
      setErrorMsg("Velg en Nordnet CSV-fil eller lim inn CSV-innhold først.");
      return;
    }

    setLoading(true);
    setErrorMsg(null);
    setRowEdits({});
    setSelectedRows({});
    setLookupRowNum(null);
    try {
      let res: Response;
      if (selectedFile) {
        const formData = new FormData();
        formData.append("mode", "preview");
        formData.append("file", selectedFile);
        if (defaultAccountId) formData.append("defaultAccountId", defaultAccountId);
        res = await fetch("/api/transactions/import-nordnet", {
          method: "POST",
          body: formData,
        });
      } else {
        res = await fetch("/api/transactions/import-nordnet", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            mode: "preview",
            csvText,
            defaultAccountId: defaultAccountId || undefined,
          }),
        });
      }

      const body = (await res.json()) as NordnetImportPreview & { error?: string };
      if (!res.ok) {
        setErrorMsg(body.error ?? "Kunne ikke lese CSV-filen.");
        return;
      }

      const initialSelected: Record<number, boolean> = {};
      for (const r of body.newRows) {
        initialSelected[r.rowNumber] = true;
      }
      setSelectedRows(initialSelected);
      setPreview(body);
    } catch {
      setErrorMsg("Nettverksfeil under forhåndsvisning av Nordnet CSV.");
    } finally {
      setLoading(false);
    }
  };

  const selectedNewRows = useMemo(() => {
    if (!preview) return [];
    return preview.newRows.filter((row) => selectedRows[row.rowNumber] !== false);
  }, [preview, selectedRows]);

  const allSelected =
    Boolean(preview && preview.newRows.length > 0) &&
    selectedNewRows.length === (preview?.newRows.length ?? 0);

  const toggleSelectAll = () => {
    if (!preview) return;
    const nextVal = !allSelected;
    const nextMap: Record<number, boolean> = {};
    for (const r of preview.newRows) {
      nextMap[r.rowNumber] = nextVal;
    }
    setSelectedRows(nextMap);
  };

  const handleCommit = async () => {
    if (!preview || selectedNewRows.length === 0) return;

    setCommitting(true);
    setErrorMsg(null);
    try {
      const rowsPayload = selectedNewRows.map((row) => {
        const ov = getRowOverride(row);
        const parsedShares = Number(ov.sharesText.replace(",", "."));
        const finalShares =
          Number.isFinite(parsedShares) && parsedShares >= 0
            ? parsedShares
            : row.transaction.shares;
        return {
          ...row.transaction,
          ticker: ov.ticker.trim().toUpperCase() || row.transaction.ticker,
          shares: finalShares,
          asset_type: ov.assetType,
          rawSecurity: row.rawSecurity,
          lastPrice: row.lastPrice,
        };
      });

      const res = await fetch("/api/transactions/import-nordnet", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "commit",
          rows: rowsPayload,
        }),
      });

      const body = (await res.json()) as {
        importedCount?: number;
        createdCompanies?: string[];
        replacedOpeningBalancesCount?: number;
        error?: string;
      };

      if (!res.ok) {
        setErrorMsg(body.error ?? "Kunne ikke importere transaksjonene.");
        return;
      }

      const createdCount = body.createdCompanies?.length ?? 0;
      const replacedCount = body.replacedOpeningBalancesCount ?? 0;
      const details: string[] = [];
      if (replacedCount > 0) {
        details.push(`${replacedCount} eksisterende åpningsbalanse${replacedCount === 1 ? "" : "r"} oppdatert`);
      }
      if (createdCount > 0) {
        details.push(`${createdCount} ny${createdCount === 1 ? "" : "e"} selskapsmappe${createdCount === 1 ? "" : "r"} opprettet`);
      }

      toast.success(
        "Nordnet-import fullført",
        `${body.importedCount ?? selectedNewRows.length} poster importert${
          details.length > 0 ? ` (${details.join(", ")})` : ""
        }.`
      );
      bumpDataVersion();
      onSuccess?.();
      onClose();
    } catch {
      setErrorMsg("Nettverksfeil under lagring av importerte transaksjoner.");
    } finally {
      setCommitting(false);
    }
  };

  const inputClass =
    "w-full h-9 px-2.5 rounded-[6px] bg-control border border-hairline text-[13px] text-primary focus:outline-none focus:border-accent";

  if (!preview) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label
              htmlFor="nordnet-default-acc"
              className="block text-[11.5px] font-medium text-secondary mb-1"
            >
              Standardkonto (hvis kontonavn ikke gjenkjennes)
            </label>
            <select
              id="nordnet-default-acc"
              value={defaultAccountId}
              onChange={(e) => setDefaultAccountId(e.target.value)}
              className={inputClass}
            >
              {accounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.name} ({acc.type})
                </option>
              ))}
            </select>
          </div>

          <div>
            <span className="block text-[11.5px] font-medium text-secondary mb-1">
              Last opp Nordnet CSV-eksport (UTF-8 / UTF-16)
            </span>
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,.tsv,.txt,text/csv"
              onChange={handleFileChange}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="w-full h-9 px-3 rounded-[6px] bg-control hover:bg-control-active border border-dashed border-hairline text-[12.5px] text-primary flex items-center justify-center gap-2 transition-colors cursor-pointer truncate"
            >
              <Upload className="h-3.5 w-3.5 text-secondary shrink-0" />
              <span className="truncate">
                {selectedFile ? selectedFile.name : "Velg .csv-fil fra Nordnet..."}
              </span>
            </button>
          </div>
        </div>

        <div>
          <label
            htmlFor="nordnet-csv-paste"
            className="block text-[11.5px] font-medium text-secondary mb-1"
          >
            Eller lim inn CSV/TSV-tekst direkte
          </label>
          <textarea
            id="nordnet-csv-paste"
            rows={7}
            value={csvText}
            onChange={(e) => {
              setCsvText(e.target.value);
              if (selectedFile) setSelectedFile(null);
            }}
            placeholder={
              "Handel\tValuta\tAntall\tGAV\t% i dag\tsiste kurs\tBelåningsverdi\tVerdi NOK\tAvkast.\tAvkast. NOK\tISIN\tMarket\nEller Nordnet Transaksjoner (Bokføringsdag / Handelsdag + Transaksjonstype)"
            }
            className="w-full px-3 py-2 rounded-[6px] bg-control border border-hairline font-mono text-[11.5px] text-primary placeholder:text-muted focus:outline-none focus:border-accent resize-y"
          />
          <p className="text-[11.5px] text-muted mt-1">
            Støtter både Nordnet <strong>Transaksjoner</strong> og{" "}
            <strong>Beholdning / Portefølje</strong> med automatisk <span className="font-mono">GBp/GBX</span>-normalisering, eksakt kjøps-FX fra <span className="font-mono">Avkast. NOK</span>, idempotent re-import uten dobling og avvikskontroll før import.
          </p>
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
          <Button type="button" variant="primary" loading={loading} onClick={handlePreview}>
            Forhåndsvis import
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {preview.detectedFormat && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-secondary">
          <span className="inline-flex items-center gap-2">
            <span>Gjenkjent format:</span>
            <Badge variant={preview.detectedFormat === "holdings" ? "positive" : "neutral"}>
              {preview.detectedFormat === "holdings"
                ? "Nordnet Beholdning (Åpningsbalanse)"
                : "Nordnet Transaksjoner"}
            </Badge>
          </span>
          <span className="text-[11.5px] text-muted">
            Koding: {preview.detectedEncoding} · Huk av rader og rett ticker/antall ved behov
          </span>
        </div>
      )}

      {/* Summary strip */}
      <div className="grid grid-cols-4 border border-hairline rounded-[6px] bg-canvas divide-x divide-divider text-center py-2.5 tabular-nums-lining">
        <div>
          <div className="text-[11px] text-secondary">Nye / oppdaterte</div>
          <div className="text-[16px] font-semibold text-accent-text mt-0.5">
            {preview.summary.newCount}
          </div>
        </div>
        <div>
          <div className="text-[11px] text-secondary">Duplikater</div>
          <div className="text-[16px] font-semibold text-secondary mt-0.5">
            {preview.summary.duplicateCount}
          </div>
        </div>
        <div>
          <div className="text-[11px] text-secondary">Ignorert</div>
          <div className="text-[16px] font-semibold text-muted mt-0.5">
            {preview.summary.skippedCount}
          </div>
        </div>
        <div>
          <div className="text-[11px] text-secondary">Feil</div>
          <div
            className={`text-[16px] font-semibold mt-0.5 ${
              preview.summary.errorCount > 0 ? "text-negative" : "text-muted"
            }`}
          >
            {preview.summary.errorCount}
          </div>
        </div>
      </div>

      {/* Editable new rows table with per-row checkboxes, editable Ticker & Antall, and sanity warnings */}
      {preview.newRows.length > 0 ? (
        <div className="border border-hairline rounded-[6px] overflow-x-auto max-h-[340px]">
          <table className="w-full text-[12px] tabular-nums-lining border-collapse">
            <thead>
              <tr className="border-b border-hairline bg-rail text-secondary text-left text-[11px]">
                <th className="px-2.5 py-2 w-8 text-center">
                  <input
                    type="checkbox"
                    aria-label="Velg alle rader"
                    data-testid="import-select-all"
                    checked={allSelected}
                    onChange={toggleSelectAll}
                    className="rounded accent-accent cursor-pointer"
                  />
                </th>
                <th className="px-2 py-2 font-medium">Type / Status</th>
                <th className="px-2 py-2 font-medium">Ticker (redigerbar)</th>
                <th className="px-2 py-2 font-medium text-right">Antall</th>
                <th className="px-2 py-2 font-medium text-right">Kurs / GAV</th>
                <th className="px-2 py-2 font-medium text-right">Kjøps-FX</th>
                <th className="px-2.5 py-2 font-medium text-right">Verdi-sjekk</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-divider">
              {preview.newRows.map((row) => {
                const ov = getRowOverride(row);
                const isSelected = selectedRows[row.rowNumber] !== false;
                const isLookingUpThisRow = lookupRowNum === row.rowNumber;
                const isForeign = row.transaction.currency.toUpperCase() !== "NOK";
                const isTickerManuallyEdited = Boolean(ov.editedTicker);
                const hasWarning =
                  !isTickerManuallyEdited &&
                  Boolean(row.currencyMismatch || row.valueSanityWarning);

                return (
                  <React.Fragment key={`${row.rowNumber}-${row.fingerprint}`}>
                    <tr className={isSelected ? "" : "opacity-50"}>
                      <td className="px-2.5 py-1.5 text-center">
                        <input
                          type="checkbox"
                          aria-label={`Velg rad ${row.rowNumber} (${ov.ticker})`}
                          data-testid={`import-row-select-${row.rowNumber}`}
                          checked={isSelected}
                          onChange={(e) =>
                            setSelectedRows((prev) => ({
                              ...prev,
                              [row.rowNumber]: e.target.checked,
                            }))
                          }
                          className="rounded accent-accent cursor-pointer"
                        />
                      </td>
                      <td className="px-2 py-1.5 whitespace-nowrap">
                        <div className="flex flex-wrap items-center gap-1">
                          <Badge variant={getTransactionTypeVariant(row.transaction.type)}>
                            {getTransactionTypeLabel(row.transaction.type)}
                          </Badge>
                          {row.transaction.ticker !== "CASH" && (
                            <button
                              type="button"
                              title="Klikk for å bytte mellom Aksje og Fond"
                              data-testid={`import-row-asset-type-${row.rowNumber}`}
                              onClick={() =>
                                updateRowOverride(row, {
                                  assetType:
                                    ov.assetType === "index_fund" ? "equity" : "index_fund",
                                })
                              }
                              className={`inline-flex items-center px-1.5 py-0.5 rounded-[5px] border text-[11px] leading-[1.2] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                                ov.assetType === "index_fund"
                                  ? "bg-accent-soft text-accent-text border-accent/25 hover:bg-accent/20"
                                  : "bg-control text-secondary border-hairline hover:text-primary hover:bg-control-active"
                              }`}
                            >
                              {ov.assetType === "index_fund" ? "Fond" : "Aksje"}
                            </button>
                          )}
                        </div>
                        <div className="text-[10.5px] text-muted mt-0.5">
                          {formatShortDate(row.transaction.date)} · {row.transaction.account_id}
                        </div>
                        {row.replacesExistingOpeningBalance && (
                          <div className="mt-1">
                            <Badge
                              variant="warning"
                              title="Erstatter eksisterende åpningsbalanse uten å doble aksjer"
                            >
                              <RefreshCw className="h-2.5 w-2.5" />
                              <span>
                                Oppdaterer eksisterende
                                {typeof row.previousOpeningShares === "number"
                                  ? ` (${formatNumber(row.previousOpeningShares, 2)} → ${ov.sharesText})`
                                  : ""}
                              </span>
                            </Badge>
                          </div>
                        )}
                      </td>
                      <td className="px-2 py-1.5 min-w-[168px]">
                        <div className="flex items-center gap-1">
                          <input
                            type="text"
                            aria-label={`Ticker for rad ${row.rowNumber}`}
                            data-testid={`import-row-ticker-${row.rowNumber}`}
                            value={ov.ticker}
                            onChange={(e) =>
                              updateRowOverride(row, {
                                ticker: e.target.value.toUpperCase(),
                                editedTicker: true,
                              })
                            }
                            className="h-7 w-[96px] px-2 rounded-[5px] bg-control border border-hairline text-[12px] font-medium uppercase text-primary focus:outline-none focus:border-accent"
                          />
                          {row.transaction.ticker !== "CASH" && (
                            <button
                              type="button"
                              title="Slå opp ticker via Yahoo / ISIN"
                              onClick={() => void handleRowSearch(row)}
                              className="h-7 px-1.5 rounded-[5px] bg-control hover:bg-control-active border border-hairline text-[11px] text-secondary hover:text-primary inline-flex items-center gap-1 cursor-pointer transition-colors"
                            >
                              {isLookingUpThisRow && lookupLoading ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <Search className="h-3 w-3" />
                              )}
                              <span>Slå opp</span>
                            </button>
                          )}
                        </div>
                        {row.rawSecurity && (
                          <div
                            className="text-[10.5px] text-muted truncate max-w-[175px] mt-0.5"
                            title={`${row.rawSecurity}${row.isin ? ` (${row.isin})` : ""}`}
                          >
                            {row.rawSecurity}
                            {row.isin ? ` · ${row.isin}` : ""}
                          </div>
                        )}
                      </td>
                      <td className="px-2 py-1.5 text-right whitespace-nowrap">
                        <input
                          type="number"
                          step="any"
                          min="0"
                          aria-label={`Antall for rad ${row.rowNumber}`}
                          data-testid={`import-row-shares-${row.rowNumber}`}
                          value={ov.sharesText}
                          onChange={(e) =>
                            updateRowOverride(row, { sharesText: e.target.value })
                          }
                          className="h-7 w-[74px] px-2 text-right rounded-[5px] bg-control border border-hairline text-[12px] text-primary tabular-nums-lining focus:outline-none focus:border-accent"
                        />
                      </td>
                      <td className="px-2 py-1.5 text-right text-primary whitespace-nowrap">
                        {formatCurrency(
                          row.transaction.price,
                          row.transaction.currency,
                          Math.abs(
                            row.transaction.price * 100 - Math.round(row.transaction.price * 100)
                          ) > 0.001
                            ? 4
                            : 2
                        )}
                      </td>
                      <td className="px-2 py-1.5 text-right whitespace-nowrap">
                        {isForeign ? (
                          <div>
                            <div className="text-primary font-medium">
                              {formatNumber(row.transaction.fx_rate, 4)}
                            </div>
                            {row.purchaseFxSource === "avkast_nok" ? (
                              <span
                                className="inline-block text-[10px] font-medium text-accent-text"
                                title="Eksakt historisk kjøpskurs beregnet fra Nordnets Avkast. NOK"
                              >
                                Fra Avkast. NOK
                              </span>
                            ) : row.purchaseFxSource === "current_fx" ? (
                              <span className="inline-block text-[10px] text-muted">Dagens FX</span>
                            ) : null}
                          </div>
                        ) : (
                          <span className="text-muted">NOK</span>
                        )}
                      </td>
                      <td className="px-2.5 py-1.5 text-right min-w-[116px]">
                        {isTickerManuallyEdited ? (
                          <div className="inline-flex flex-col items-end gap-0.5">
                            <span
                              data-testid={`import-row-manual-edit-${row.rowNumber}`}
                              className="text-[11px] font-medium text-secondary"
                            >
                              Endret manuelt
                            </span>
                            {typeof row.expectedValueNok === "number" && (
                              <span className="text-[10px] text-muted tabular-nums-lining">
                                {formatNOK(row.expectedValueNok, 0)}
                              </span>
                            )}
                          </div>
                        ) : hasWarning ? (
                          <div
                            title={
                              row.valueSanityWarning ??
                              `Valutamismatch: CSV har ${row.transaction.currency}, Yahoo-ticker har ${row.resolvedCurrency}`
                            }
                            className="inline-flex flex-col items-end gap-0.5"
                          >
                            <Badge variant="warning">
                              <AlertTriangle className="h-2.5 w-2.5" />
                              <span>{row.currencyMismatch ? "Valutamismatch" : "Avvik > 5 %"}</span>
                            </Badge>
                            {typeof row.expectedValueNok === "number" &&
                              typeof row.computedValueNok === "number" && (
                                <span className="text-[10px] text-warning tabular-nums-lining leading-tight">
                                  CSV {formatNOK(row.expectedValueNok, 0)} vs.{" "}
                                  {formatNOK(row.computedValueNok, 0)}
                                </span>
                              )}
                          </div>
                        ) : typeof row.expectedValueNok === "number" ? (
                          <span className="text-[11px] text-secondary">
                            {formatNOK(row.expectedValueNok, 0)}
                          </span>
                        ) : (
                          <span className="text-[11px] text-muted">OK</span>
                        )}
                      </td>
                    </tr>

                    {/* Inline search results picker when user clicks "Slå opp" on a row */}
                    {isLookingUpThisRow && (
                      <tr className="bg-canvas">
                        <td colSpan={7} className="px-3 py-2">
                          <div className="flex items-center justify-between gap-2 mb-1.5">
                            <span className="text-[11px] font-medium text-secondary">
                              Velg riktig ticker for «{row.rawSecurity || ov.ticker}»:
                            </span>
                            <button
                              type="button"
                              onClick={() => setLookupRowNum(null)}
                              className="text-[11px] text-muted hover:text-primary cursor-pointer"
                            >
                              Lukk
                            </button>
                          </div>
                          {lookupLoading ? (
                            <div className="text-[11.5px] text-muted py-1">Søker…</div>
                          ) : lookupHits.length === 0 ? (
                            <div className="text-[11.5px] text-muted py-1">
                              Ingen treff funnet — skriv inn ønsket Yahoo-ticker direkte i feltet over.
                            </div>
                          ) : (
                            <div className="flex flex-wrap gap-1.5">
                              {lookupHits.map((hit) => {
                                const isFund =
                                  hit.assetType === "index_fund" ||
                                  hit.quoteType === "ETF" ||
                                  hit.quoteType === "MUTUALFUND";
                                return (
                                  <button
                                    key={`${hit.ticker}-${hit.exchange}`}
                                    type="button"
                                    onClick={() => {
                                      updateRowOverride(row, {
                                        ticker: hit.ticker.toUpperCase(),
                                        assetType: isFund ? "index_fund" : "equity",
                                        editedTicker: true,
                                      });
                                      setLookupRowNum(null);
                                    }}
                                    className="px-2 py-1 rounded-[5px] bg-surface hover:bg-control-active border border-hairline text-[11.5px] text-left transition-colors cursor-pointer inline-flex items-center gap-1.5"
                                  >
                                    <span className="font-semibold text-primary">{hit.ticker}</span>
                                    <span className="text-secondary truncate max-w-[140px]">
                                      {hit.name}
                                    </span>
                                    <span className="text-[10.5px] text-muted">
                                      {hit.exchange} · {hit.currency}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : preview.errors.length === 0 ? (
        <div className="flex items-center gap-2.5 px-3 py-3 rounded-[6px] bg-canvas border border-hairline text-[12.5px] text-secondary">
          <CheckCircle2 className="h-4 w-4 text-accent-text shrink-0" />
          <span>
            Ingen nye transaksjoner å importere — alle gjenkjente rader finnes allerede.
          </span>
        </div>
      ) : null}

      {/* Duplicates info */}
      {preview.duplicates.length > 0 && (
        <div className="px-3 py-2 rounded-[6px] bg-control border border-hairline text-[12px] text-secondary">
          {preview.duplicates.length} uendret(e) duplikat(er) gjenkjent og utelatt automatisk for å unngå dobbeltføring.
        </div>
      )}

      {/* Errors list */}
      {preview.errors.length > 0 && (
        <div className="px-3 py-2.5 rounded-[6px] bg-negative-soft border border-negative/30 space-y-1">
          <div className="flex items-center gap-1.5 text-[12px] font-medium text-negative">
            <AlertTriangle className="h-3.5 w-3.5" />
            <span>{preview.errors.length} rad(er) med parse-feil</span>
          </div>
          <ul className="text-[11.5px] text-negative/90 space-y-0.5 pl-5 list-disc">
            {preview.errors.slice(0, 5).map((err) => (
              <li key={err.rowNumber}>
                Rad {err.rowNumber}: {err.message}
              </li>
            ))}
          </ul>
        </div>
      )}

      {errorMsg && (
        <div className="px-3 py-2 rounded-[6px] bg-negative-soft border border-negative/30 text-[12px] text-negative">
          {errorMsg}
        </div>
      )}

      <div className="flex items-center justify-between gap-2 pt-2 border-t border-divider">
        <Button type="button" variant="ghost" onClick={() => setPreview(null)}>
          Tilbake
        </Button>
        <div className="flex items-center gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Avbryt
          </Button>
          <Button
            type="button"
            variant="primary"
            data-testid="import-commit-selected-btn"
            loading={committing}
            disabled={selectedNewRows.length === 0}
            onClick={handleCommit}
          >
            Importer {selectedNewRows.length} valgte post
            {selectedNewRows.length === 1 ? "" : "er"}
          </Button>
        </div>
      </div>
    </div>
  );
}

export function NordnetImportModal({
  open,
  onClose,
  accounts,
  onSuccess,
}: NordnetImportModalProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Importer Nordnet CSV"
      subtitle="Velg rader, kontroller verdi-sjekk/FX og rett tickere eller antall før import"
      size="xl"
    >
      {open && <NordnetImportInner onClose={onClose} accounts={accounts} onSuccess={onSuccess} />}
    </Modal>
  );
}
