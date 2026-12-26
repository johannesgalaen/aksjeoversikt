"use client";

import React, { useRef, useState } from "react";
import { Upload, CheckCircle2, AlertTriangle } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { formatCurrency, formatNumber } from "@/components/ui/PrivacyValue";
import { useAppState } from "@/contexts/AppStateContext";
import { useToast } from "@/contexts/ToastContext";
import {
  formatShortDate,
  getTransactionTypeLabel,
  getTransactionTypeVariant,
} from "./formatters";
import type { Account, NordnetImportPreview } from "@/lib/types";

export interface NordnetImportModalProps {
  open: boolean;
  onClose: () => void;
  accounts: Account[];
  onSuccess?: () => void;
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
  const [loading, setLoading] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    setSelectedFile(file);
    setErrorMsg(null);
    setPreview(null);
  };

  const handlePreview = async () => {
    if (!selectedFile && !csvText.trim()) {
      setErrorMsg("Velg en Nordnet CSV-fil eller lim inn CSV-innhold først.");
      return;
    }

    setLoading(true);
    setErrorMsg(null);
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

      setPreview(body);
    } catch {
      setErrorMsg("Nettverksfeil under forhåndsvisning av Nordnet CSV.");
    } finally {
      setLoading(false);
    }
  };

  const handleCommit = async () => {
    if (!preview || preview.newRows.length === 0) return;

    setCommitting(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/transactions/import-nordnet", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "commit",
          rows: preview.newRows.map((r) => r.transaction),
        }),
      });

      const body = (await res.json()) as {
        importedCount?: number;
        error?: string;
      };

      if (!res.ok) {
        setErrorMsg(body.error ?? "Kunne ikke importere transaksjonene.");
        return;
      }

      toast.success(
        "Nordnet-import fullført",
        `${body.importedCount ?? preview.newRows.length} transaksjoner ble importert til transactions.csv.`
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
            <label htmlFor="nordnet-default-acc" className="block text-[11.5px] font-medium text-secondary mb-1">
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
          <label htmlFor="nordnet-csv-paste" className="block text-[11.5px] font-medium text-secondary mb-1">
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
            placeholder={"Bokføringsdag\tPortefølje\tTransaksjonstype\tVerdipapir\tISIN\tAntall\tKurs\tKurtasje\tValuta\tValutakurs\n2026-11-15\tASK\tKJØPT\tEquinor\tNO0010096985\t25\t271,50\t29,00\tNOK\t1,00"}
            className="w-full px-3 py-2 rounded-[6px] bg-control border border-hairline font-mono text-[11.5px] text-primary placeholder:text-muted focus:outline-none focus:border-accent resize-y"
          />
          <p className="text-[11.5px] text-muted mt-1">
            Støtter ASK, AF og IKZ, norske desimalkomma, tab/semikolon og automatisk duplikatsjekk mot eksisterende transaksjoner.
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
          <Button
            type="button"
            variant="primary"
            loading={loading}
            onClick={handlePreview}
          >
            Forhåndsvis import
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Summary strip */}
      <div className="grid grid-cols-4 border border-hairline rounded-[6px] bg-canvas divide-x divide-divider text-center py-2.5 tabular-nums-lining">
        <div>
          <div className="text-[11px] text-secondary">Nye rader</div>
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

      {/* New rows table */}
      {preview.newRows.length > 0 ? (
        <div className="border border-hairline rounded-[6px] overflow-x-auto max-h-[260px]">
          <table className="w-full text-[12px] tabular-nums-lining border-collapse">
            <thead>
              <tr className="border-b border-hairline bg-rail text-secondary text-left">
                <th className="px-2.5 py-2 font-medium">Dato</th>
                <th className="px-2.5 py-2 font-medium">Konto</th>
                <th className="px-2.5 py-2 font-medium">Type</th>
                <th className="px-2.5 py-2 font-medium">Ticker</th>
                <th className="px-2.5 py-2 font-medium text-right">Antall</th>
                <th className="px-2.5 py-2 font-medium text-right">Kurs</th>
                <th className="px-2.5 py-2 font-medium text-right">Kurtasje</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-divider">
              {preview.newRows.map((row) => (
                <tr key={`${row.rowNumber}-${row.fingerprint}`}>
                  <td className="px-2.5 py-1.5 text-secondary">
                    {formatShortDate(row.transaction.date)}
                  </td>
                  <td className="px-2.5 py-1.5 text-primary">{row.transaction.account_id}</td>
                  <td className="px-2.5 py-1.5">
                    <Badge variant={getTransactionTypeVariant(row.transaction.type)}>
                      {getTransactionTypeLabel(row.transaction.type)}
                    </Badge>
                  </td>
                  <td className="px-2.5 py-1.5 font-medium text-primary">
                    {row.transaction.ticker}
                  </td>
                  <td className="px-2.5 py-1.5 text-right text-primary">
                    {formatNumber(row.transaction.shares, 2)}
                  </td>
                  <td className="px-2.5 py-1.5 text-right text-primary">
                    {formatCurrency(row.transaction.price, row.transaction.currency, 2)}
                  </td>
                  <td className="px-2.5 py-1.5 text-right text-secondary">
                    {formatNumber(row.transaction.fee, 0)} kr
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="flex items-center gap-2.5 px-3 py-3 rounded-[6px] bg-canvas border border-hairline text-[12.5px] text-secondary">
          <CheckCircle2 className="h-4 w-4 text-accent-text shrink-0" />
          <span>Ingen nye transaksjoner å importere — alle gjenkjente rader finnes allerede.</span>
        </div>
      )}

      {/* Duplicates info */}
      {preview.duplicates.length > 0 && (
        <div className="px-3 py-2 rounded-[6px] bg-control border border-hairline text-[12px] text-secondary">
          {preview.duplicates.length} duplikat(er) gjenkjent og utelatt automatisk for å unngå dobbeltføring.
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
            loading={committing}
            disabled={preview.newRows.length === 0}
            onClick={handleCommit}
          >
            Importer {preview.newRows.length} transaksjon{preview.newRows.length === 1 ? "" : "er"}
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
      subtitle="Støtter Nordnet-eksport for ASK, AF og IKZ med automatisk duplikatsjekk"
      size="lg"
    >
      {open && <NordnetImportInner onClose={onClose} accounts={accounts} onSuccess={onSuccess} />}
    </Modal>
  );
}
