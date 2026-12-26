"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { Search } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { useAppState } from "@/contexts/AppStateContext";
import { useToast } from "@/contexts/ToastContext";

interface LookupResponse {
  ticker?: string;
  name?: string;
  exchange?: string;
  currency?: string;
  sector?: string;
  country?: string;
  price?: number | null;
  currentPrice?: number | null;
  website?: string;
  error?: string;
}

function AddCompanyForm({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const { bumpDataVersion } = useAppState();
  const toast = useToast();

  const [ticker, setTicker] = useState("");
  const [name, setName] = useState("");
  const [exchange, setExchange] = useState("OSE");
  const [currency, setCurrency] = useState("NOK");
  const [sector, setSector] = useState("");
  const [country, setCountry] = useState("Norge");
  const [status, setStatus] = useState<"portfolio" | "watchlist">("watchlist");
  const [conviction, setConviction] = useState<"Høy" | "Middels" | "Lav">("Middels");
  const [targetWeightPct, setTargetWeightPct] = useState("5");
  const [currentPrice, setCurrentPrice] = useState("");
  const [website, setWebsite] = useState("");

  const [lookingUp, setLookingUp] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [lookupHint, setLookupHint] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleLookup = async () => {
    const clean = ticker.trim().toUpperCase();
    if (!clean) {
      setErrorMsg("Skriv inn en ticker først (f.eks. EQNR.OL, DNB.OL, AAPL).");
      return;
    }
    setLookingUp(true);
    setErrorMsg(null);
    setLookupHint(null);
    try {
      const res = await fetch(`/api/companies/lookup?ticker=${encodeURIComponent(clean)}`);
      const data = (await res.json()) as LookupResponse;
      if (!res.ok) {
        setLookupHint(data.error ?? "Fant ikke automatiske data — fyll inn feltene manuelt.");
        return;
      }
      if (data.ticker) setTicker(data.ticker);
      if (data.name) setName(data.name);
      if (data.exchange) setExchange(data.exchange);
      if (data.currency) setCurrency(data.currency);
      if (data.sector) setSector(data.sector);
      if (data.country) setCountry(data.country);
      if (data.website) setWebsite(data.website);
      const foundPrice = data.currentPrice ?? data.price;
      if (typeof foundPrice === "number" && Number.isFinite(foundPrice)) {
        setCurrentPrice(String(foundPrice));
      }
      setLookupHint("Hentet selskapsdata automatisk. Kontroller feltene og opprett.");
    } catch {
      setLookupHint("Kunne ikke nå oppslagstjenesten — du kan fylle inn feltene manuelt.");
    } finally {
      setLookingUp(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTicker = ticker.trim().toUpperCase();
    if (!cleanTicker) {
      setErrorMsg("Ticker er påkrevd.");
      return;
    }
    if (!name.trim()) {
      setErrorMsg("Selskapsnavn er påkrevd.");
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    try {
      const parsedTarget = Number(targetWeightPct.replace(",", "."));
      const parsedPrice = Number(currentPrice.replace(",", "."));

      const res = await fetch("/api/companies", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ticker: cleanTicker,
          name: name.trim(),
          exchange: exchange.trim() || "OSE",
          currency: currency.trim().toUpperCase() || "NOK",
          sector: sector.trim() || "Annet",
          country: country.trim() || "Norge",
          status,
          conviction,
          target_weight_pct: Number.isFinite(parsedTarget) ? parsedTarget : 0,
          current_price: Number.isFinite(parsedPrice) && parsedPrice > 0 ? parsedPrice : undefined,
          website: website.trim() || undefined,
        }),
      });

      const body = (await res.json().catch(() => ({}))) as { error?: string; ticker?: string };
      if (!res.ok) {
        setErrorMsg(body.error ?? "Kunne ikke opprette selskap.");
        return;
      }

      const finalTicker = body.ticker ?? cleanTicker;
      toast.success("Selskap opprettet", `${finalTicker} er lagt til med tese, valuation og kvartalsmappe.`);
      bumpDataVersion();
      onClose();
      router.push(`/companies/${encodeURIComponent(finalTicker)}`);
    } catch {
      setErrorMsg("Nettverksfeil ved oppretting av selskap.");
    } finally {
      setSubmitting(false);
    }
  };

  const inputClass =
    "w-full h-9 px-2.5 rounded-[6px] bg-control border border-hairline text-[13px] text-primary placeholder:text-muted focus:outline-none focus:border-accent";
  const labelClass = "block text-[11.5px] font-medium text-secondary mb-1";

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div>
        <label htmlFor="add-company-ticker" className={labelClass}>
          Ticker (f.eks. EQNR.OL, DNB.OL, MSFT, EVO.ST)
        </label>
        <div className="flex items-center gap-2">
          <input
            id="add-company-ticker"
            type="text"
            value={ticker}
            onChange={(e) => setTicker(e.target.value.toUpperCase())}
            placeholder="f.eks. DNB.OL eller AAPL"
            className={`${inputClass} uppercase font-medium`}
            autoFocus
          />
          <Button
            type="button"
            variant="secondary"
            size="md"
            loading={lookingUp}
            onClick={handleLookup}
            leftIcon={<Search className="h-3.5 w-3.5" />}
          >
            Slå opp
          </Button>
        </div>
        {lookupHint && <p className="text-[11.5px] text-secondary mt-1.5">{lookupHint}</p>}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="sm:col-span-2">
          <label htmlFor="add-company-name" className={labelClass}>
            Selskapsnavn
          </label>
          <input
            id="add-company-name"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="f.eks. DNB Bank ASA"
            className={inputClass}
            required
          />
        </div>

        <div>
          <label htmlFor="add-company-exchange" className={labelClass}>
            Børs
          </label>
          <input
            id="add-company-exchange"
            type="text"
            value={exchange}
            onChange={(e) => setExchange(e.target.value)}
            placeholder="OSE / NASDAQ / STO"
            className={inputClass}
          />
        </div>

        <div>
          <label htmlFor="add-company-currency" className={labelClass}>
            Valuta
          </label>
          <select
            id="add-company-currency"
            value={currency}
            onChange={(e) => setCurrency(e.target.value)}
            className={inputClass}
          >
            <option value="NOK">NOK</option>
            <option value="USD">USD</option>
            <option value="EUR">EUR</option>
            <option value="SEK">SEK</option>
            <option value="DKK">DKK</option>
            <option value="GBP">GBP</option>
          </select>
        </div>

        <div>
          <label htmlFor="add-company-sector" className={labelClass}>
            Sektor
          </label>
          <input
            id="add-company-sector"
            type="text"
            value={sector}
            onChange={(e) => setSector(e.target.value)}
            placeholder="f.eks. Finans, Teknologi, Energi"
            className={inputClass}
          />
        </div>

        <div>
          <label htmlFor="add-company-country" className={labelClass}>
            Land
          </label>
          <input
            id="add-company-country"
            type="text"
            value={country}
            onChange={(e) => setCountry(e.target.value)}
            placeholder="f.eks. Norge, USA, Sverige"
            className={inputClass}
          />
        </div>

        <div>
          <label htmlFor="add-company-status" className={labelClass}>
            Status
          </label>
          <select
            id="add-company-status"
            value={status}
            onChange={(e) => setStatus(e.target.value as "portfolio" | "watchlist")}
            className={inputClass}
          >
            <option value="portfolio">Portefølje</option>
            <option value="watchlist">Watchlist</option>
          </select>
        </div>

        <div>
          <label htmlFor="add-company-conviction" className={labelClass}>
            Conviction
          </label>
          <select
            id="add-company-conviction"
            value={conviction}
            onChange={(e) => setConviction(e.target.value as "Høy" | "Middels" | "Lav")}
            className={inputClass}
          >
            <option value="Høy">Høy</option>
            <option value="Middels">Middels</option>
            <option value="Lav">Lav</option>
          </select>
        </div>

        <div>
          <label htmlFor="add-company-target-weight" className={labelClass}>
            Målvekt (%)
          </label>
          <input
            id="add-company-target-weight"
            type="number"
            step="0.5"
            min="0"
            max="100"
            value={targetWeightPct}
            onChange={(e) => setTargetWeightPct(e.target.value)}
            className={`${inputClass} tabular-nums-lining`}
          />
        </div>

        <div>
          <label htmlFor="add-company-price" className={labelClass}>
            Gjeldende kurs (valgfritt)
          </label>
          <input
            id="add-company-price"
            type="number"
            step="0.01"
            min="0"
            value={currentPrice}
            onChange={(e) => setCurrentPrice(e.target.value)}
            placeholder="Hentes automatisk"
            className={`${inputClass} tabular-nums-lining`}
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
        <Button type="submit" variant="primary" loading={submitting}>
          Opprett selskap
        </Button>
      </div>
    </form>
  );
}

export function AddCompanyModal() {
  const { isAddCompanyOpen, closeAddCompany } = useAppState();

  return (
    <Modal
      open={isAddCompanyOpen}
      onClose={closeAddCompany}
      title="Legg til nytt selskap"
      subtitle="Oppretter company.yaml, thesis.md, valuation.yaml og quarters/metrics.yaml"
      size="md"
    >
      {isAddCompanyOpen && <AddCompanyForm onClose={closeAddCompany} />}
    </Modal>
  );
}
