"use client";

import React, { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Loader2, Search } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { useAppState } from "@/contexts/AppStateContext";
import { useToast } from "@/contexts/ToastContext";

export interface CompanySearchHit {
  ticker: string;
  name: string;
  exchange: string;
  currency: string;
  quoteType?: string;
  assetType?: "equity" | "index_fund";
  country?: string;
  alreadyExists?: boolean;
  isPrimaryExchange?: boolean;
}

interface SearchApiResponse {
  query?: string;
  results?: CompanySearchHit[];
}

interface LookupResponse {
  ticker?: string;
  name?: string;
  exchange?: string;
  currency?: string;
  sector?: string;
  country?: string;
  asset_type?: "equity" | "index_fund";
  company?: {
    asset_type?: "equity" | "index_fund";
  } | null;
  price?: number | null;
  currentPrice?: number | null;
  website?: string;
  baseline?: Record<string, unknown>;
  error?: string;
}

const SUPPORTED_CURRENCIES = [
  "NOK",
  "USD",
  "EUR",
  "SEK",
  "DKK",
  "GBP",
  "CAD",
  "CHF",
  "AUD",
  "JPY",
] as const;

function AddCompanyForm({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const { bumpDataVersion } = useAppState();
  const toast = useToast();

  // Live search state
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<CompanySearchHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [highlightedIdx, setHighlightedIdx] = useState(0);
  const searchBoxRef = useRef<HTMLDivElement | null>(null);

  // Company fields
  const [assetType, setAssetType] = useState<"equity" | "index_fund">("equity");
  const [ticker, setTicker] = useState("");
  const [name, setName] = useState("");
  const [exchange, setExchange] = useState("OSE");
  const [currency, setCurrency] = useState("NOK");
  const [sector, setSector] = useState("");
  const [country, setCountry] = useState("Norge");
  const [status, setStatus] = useState<"portfolio" | "watchlist">("watchlist");
  const [currentPrice, setCurrentPrice] = useState("");
  const [website, setWebsite] = useState("");
  const [baseline, setBaseline] = useState<Record<string, unknown> | undefined>(undefined);

  const [lookingUp, setLookingUp] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [lookupHint, setLookupHint] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Close dropdown on outside click
  useEffect(() => {
    function handleOutsideClick(e: MouseEvent) {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, []);

  // Debounced live autocomplete against GET /api/companies/search?q=
  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (trimmed.length < 1) {
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setSearching(true);
      try {
        const res = await fetch(`/api/companies/search?q=${encodeURIComponent(trimmed)}`, {
          signal: controller.signal,
        });
        if (!res.ok) {
          setSearchResults([]);
          return;
        }
        const payload = (await res.json()) as SearchApiResponse;
        const hits = Array.isArray(payload.results) ? payload.results.slice(0, 8) : [];
        setSearchResults(hits);
        setHighlightedIdx(0);
      } catch {
        if (!controller.signal.aborted) {
          setSearchResults([]);
        }
      } finally {
        if (!controller.signal.aborted) {
          setSearching(false);
        }
      }
    }, 200);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [searchQuery]);

  const performLookup = async (rawTicker: string, fallbackHit?: CompanySearchHit) => {
    const clean = rawTicker.trim().toUpperCase();
    if (!clean) {
      setErrorMsg("Skriv inn et selskapsnavn eller en ticker først (f.eks. CSU, DNB.OL, AAPL).");
      return;
    }

    if (fallbackHit) {
      setTicker(fallbackHit.ticker);
      setName(fallbackHit.name);
      if (fallbackHit.exchange) setExchange(fallbackHit.exchange);
      if (fallbackHit.currency) setCurrency(fallbackHit.currency.toUpperCase());
      if (fallbackHit.country) setCountry(fallbackHit.country);
      const hitIsFund =
        fallbackHit.assetType === "index_fund" ||
        fallbackHit.quoteType === "ETF" ||
        fallbackHit.quoteType === "MUTUALFUND";
      if (hitIsFund) {
        setAssetType("index_fund");
        if (!sector) setSector("Indeksfond");
      }
    }

    setLookingUp(true);
    setErrorMsg(null);
    setLookupHint(null);
    try {
      const res = await fetch(`/api/companies/lookup?ticker=${encodeURIComponent(clean)}`);
      const data = (await res.json()) as LookupResponse;
      if (!res.ok) {
        setLookupHint(data.error ?? "Fant ikke fullstendige data — kontroller og fyll inn manuelt.");
        return;
      }
      if (data.ticker) setTicker(data.ticker);
      if (data.name) setName(data.name);
      if (data.exchange) setExchange(data.exchange);
      if (data.currency) setCurrency(data.currency.toUpperCase());
      if (data.sector) setSector(data.sector);
      if (data.country) setCountry(data.country);
      if (data.website) setWebsite(data.website);
      const detectedAssetType = data.asset_type ?? data.company?.asset_type;
      if (detectedAssetType === "index_fund") {
        setAssetType("index_fund");
      } else if (detectedAssetType === "equity") {
        setAssetType("equity");
      }
      if (data.baseline && typeof data.baseline === "object") {
        setBaseline(data.baseline);
      }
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

  const handleSelectHit = (hit: CompanySearchHit) => {
    setDropdownOpen(false);
    setSearchQuery(`${hit.ticker} — ${hit.name}`);
    void performLookup(hit.ticker, hit);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTicker = (ticker.trim() || searchQuery.trim()).toUpperCase();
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
      const parsedPrice = Number(currentPrice.replace(",", "."));

      const res = await fetch("/api/companies", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ticker: cleanTicker,
          name: name.trim(),
          exchange: exchange.trim() || "OSE",
          currency: currency.trim().toUpperCase() || "NOK",
          sector: sector.trim() || (assetType === "index_fund" ? "Indeksfond" : "Annet"),
          country: country.trim() || "Norge",
          status,
          asset_type: assetType,
          current_price: Number.isFinite(parsedPrice) && parsedPrice > 0 ? parsedPrice : undefined,
          website: website.trim() || undefined,
          baseline,
        }),
      });

      const body = (await res.json().catch(() => ({}))) as { error?: string; ticker?: string };
      if (!res.ok) {
        setErrorMsg(body.error ?? "Kunne ikke opprette selskap.");
        return;
      }

      const finalTicker = body.ticker ?? cleanTicker;
      toast.success(
        "Selskap opprettet",
        `${finalTicker} er lagt til med tese, valuation og kvartalsmappe.`
      );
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

  const clampedIdx = Math.min(highlightedIdx, Math.max(0, searchResults.length - 1));
  const showDropdown = dropdownOpen && searchQuery.trim().length > 0;
  const currencyOptions = SUPPORTED_CURRENCIES.includes(
    currency as (typeof SUPPORTED_CURRENCIES)[number]
  )
    ? SUPPORTED_CURRENCIES
    : [...SUPPORTED_CURRENCIES, currency];

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {/* Asset type segmented control: Enkeltaksje vs Indeksfond / ETF */}
      <div>
        <span className={labelClass}>Type verdipapir</span>
        <div
          role="group"
          aria-label="Velg type verdipapir"
          className="inline-flex w-full p-0.5 rounded-[6px] bg-control border border-hairline text-[12.5px] font-medium"
        >
          <button
            type="button"
            data-testid="add-type-equity"
            onClick={() => setAssetType("equity")}
            className={`flex-1 h-8 rounded-[4px] transition-colors cursor-pointer ${
              assetType === "equity"
                ? "bg-control-active text-primary border border-hairline"
                : "text-secondary hover:text-primary border border-transparent"
            }`}
          >
            Enkeltaksje
          </button>
          <button
            type="button"
            data-testid="add-type-index-fund"
            onClick={() => {
              setAssetType("index_fund");
              if (!sector.trim()) setSector("Indeksfond");
            }}
            className={`flex-1 h-8 rounded-[4px] transition-colors cursor-pointer ${
              assetType === "index_fund"
                ? "bg-control-active text-primary border border-hairline"
                : "text-secondary hover:text-primary border border-transparent"
            }`}
          >
            Indeksfond / ETF
          </button>
        </div>
      </div>

      {/* Live autocomplete search field */}
      <div ref={searchBoxRef} className="relative">
        <label htmlFor="add-company-search" className={labelClass}>
          Søk selskap eller ticker (f.eks. CSU, Constellation, Kongsberg, DNB, Novo)
        </label>
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted"
              strokeWidth={1.7}
            />
            <input
              id="add-company-search"
              type="text"
              value={searchQuery}
              onFocus={() => {
                if (searchQuery.trim().length > 0) setDropdownOpen(true);
              }}
              onChange={(e) => {
                const next = e.target.value;
                setSearchQuery(next);
                setDropdownOpen(next.trim().length > 0);
                if (next.trim().length === 0) {
                  setSearchResults([]);
                  setSearching(false);
                }
              }}
              onKeyDown={(e) => {
                if (!showDropdown) return;
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setHighlightedIdx((i) => Math.min(i + 1, Math.max(0, searchResults.length - 1)));
                } else if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setHighlightedIdx((i) => Math.max(i - 1, 0));
                } else if (e.key === "Enter" && searchResults[clampedIdx]) {
                  e.preventDefault();
                  handleSelectHit(searchResults[clampedIdx]);
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  setDropdownOpen(false);
                }
              }}
              placeholder="Søk etter navn eller ticker..."
              className={`${inputClass} pl-8 pr-8`}
              autoComplete="off"
              autoFocus
            />
            {searching && (
              <Loader2 className="absolute right-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted animate-spin" />
            )}
          </div>
          <Button
            type="button"
            variant="secondary"
            size="md"
            loading={lookingUp}
            onClick={() => void performLookup(ticker || searchQuery)}
            leftIcon={<Search className="h-3.5 w-3.5" />}
          >
            Slå opp
          </Button>
        </div>

        {/* Live autocomplete dropdown */}
        {showDropdown && (
          <div
            role="listbox"
            aria-label="Søketreff"
            className="absolute left-0 right-0 top-[calc(100%+4px)] z-30 bg-surface border border-hairline rounded-[6px] shadow-lg overflow-hidden max-h-[260px] overflow-y-auto"
          >
            {searching && searchResults.length === 0 ? (
              <div className="px-3 py-2.5 text-[12px] text-secondary">Søker...</div>
            ) : searchResults.length === 0 ? (
              <div className="px-3 py-2.5 text-[12px] text-secondary">
                Ingen treff for «{searchQuery.trim()}» — du kan bruke «Slå opp» eller fylle inn manuelt.
              </div>
            ) : (
              searchResults.map((hit, idx) => {
                const isSelected = idx === clampedIdx;
                return (
                  <button
                    key={`${hit.ticker}-${hit.exchange}`}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onMouseEnter={() => setHighlightedIdx(idx)}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      handleSelectHit(hit);
                    }}
                    className={`w-full px-3 py-2 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer border-b border-divider last:border-b-0 ${
                      isSelected ? "bg-control-active" : "hover:bg-hover"
                    }`}
                  >
                    <div className="min-w-0 flex items-center gap-2">
                      <span className="text-[12.5px] font-semibold text-primary tabular-nums-lining shrink-0">
                        {hit.ticker}
                      </span>
                      <span className="text-[12.5px] text-secondary truncate">{hit.name}</span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0 text-[11px] text-muted tabular-nums-lining">
                      {hit.alreadyExists && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[4px] bg-accent-soft text-accent-text font-medium">
                          <Check className="h-3 w-3" strokeWidth={2} />
                          Lagt til
                        </span>
                      )}
                      <span className="px-1.5 py-0.5 rounded-[4px] bg-control border border-hairline text-secondary">
                        {hit.exchange}
                      </span>
                      <span className="font-medium text-secondary">{hit.currency}</span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        )}

        {lookupHint && <p className="text-[11.5px] text-secondary mt-1.5">{lookupHint}</p>}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label htmlFor="add-company-ticker" className={labelClass}>
            Ticker
          </label>
          <input
            id="add-company-ticker"
            type="text"
            value={ticker}
            onChange={(e) => setTicker(e.target.value.toUpperCase())}
            placeholder="f.eks. CSU.TO eller DNB.OL"
            className={`${inputClass} uppercase font-medium`}
            required
          />
        </div>

        <div>
          <label htmlFor="add-company-name" className={labelClass}>
            Selskapsnavn
          </label>
          <input
            id="add-company-name"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="f.eks. Constellation Software Inc."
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
            placeholder="OSE / TSX / NASDAQ / STO"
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
            {currencyOptions.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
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
            placeholder="f.eks. Teknologi, Finans, Energi"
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
            placeholder="f.eks. Norge, Canada, USA"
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
          <label htmlFor="add-company-price" className={labelClass}>
            {assetType === "index_fund"
              ? "Manuell NAV-kurs (valgfritt)"
              : "Gjeldende kurs (valgfritt)"}
          </label>
          <input
            id="add-company-price"
            type="number"
            step="any"
            min="0"
            value={currentPrice}
            onChange={(e) => setCurrentPrice(e.target.value)}
            placeholder={
              assetType === "index_fund"
                ? "Valgfri manuell NAV dersom fondet mangler live-feed"
                : "Hentes automatisk"
            }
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
      subtitle="Søk med live-autocomplete og opprett komplett selskapsmappe automatisk"
      size="md"
    >
      {isAddCompanyOpen && <AddCompanyForm onClose={closeAddCompany} />}
    </Modal>
  );
}
