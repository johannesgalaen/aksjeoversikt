"use client";

import React, { useEffect, useMemo, useState } from "react";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { formatCurrency, formatNOK } from "@/components/ui/PrivacyValue";
import { useAppState } from "@/contexts/AppStateContext";
import { useToast } from "@/contexts/ToastContext";
import type { Account, TransactionType } from "@/lib/types";

export interface TradeCompanyOption {
  ticker: string;
  name: string;
  currency: string;
  price?: number | null;
}

export interface TradeModalProps {
  open: boolean;
  onClose: () => void;
  accounts?: Account[];
  companies?: TradeCompanyOption[];
  fxRates?: Record<string, number>;
  defaultTicker?: string;
  defaultCurrency?: string;
  defaultPrice?: number | null;
  lockTicker?: boolean;
  onSuccess?: () => void;
}

const TRANSACTION_TYPES: Array<{ value: TransactionType; label: string }> = [
  { value: "buy", label: "Kjøp" },
  { value: "sell", label: "Salg" },
  { value: "opening_balance", label: "Åpningsbalanse" },
  { value: "dividend", label: "Utbytte" },
  { value: "deposit", label: "Innskudd" },
  { value: "withdrawal", label: "Uttak" },
  { value: "interest", label: "Rente" },
];

const CURRENCIES = ["NOK", "USD", "EUR", "SEK", "DKK", "GBP", "CAD", "CHF", "AUD", "JPY"];

function TradeFormInner({
  onClose,
  accounts: propAccounts,
  companies: propCompanies,
  fxRates: propFxRates,
  defaultTicker,
  defaultCurrency,
  defaultPrice,
  lockTicker = false,
  onSuccess,
}: Omit<TradeModalProps, "open">) {
  const { bumpDataVersion } = useAppState();
  const toast = useToast();

  const [fetchedAccounts, setFetchedAccounts] = useState<Account[]>([]);
  const [fetchedFxRates, setFetchedFxRates] = useState<Record<string, number>>({});

  const accounts = propAccounts && propAccounts.length > 0 ? propAccounts : fetchedAccounts;
  const fxRates = useMemo(
    () => (propFxRates && Object.keys(propFxRates).length > 0 ? propFxRates : fetchedFxRates),
    [propFxRates, fetchedFxRates]
  );

  const defaultAccountId = useMemo(() => {
    const inv = accounts.find((a) => a.category === "investment");
    return inv?.id ?? accounts[0]?.id ?? "";
  }, [accounts]);

  const initialCurrency = (defaultCurrency ?? "NOK").toUpperCase();
  const [type, setType] = useState<TransactionType>("buy");
  const [accountId, setAccountId] = useState<string>(defaultAccountId);
  const [ticker, setTicker] = useState<string>(defaultTicker?.toUpperCase() ?? "");
  const [date, setDate] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [shares, setShares] = useState<string>("");
  const [price, setPrice] = useState<string>(
    defaultPrice !== null && defaultPrice !== undefined && defaultPrice > 0
      ? String(defaultPrice)
      : ""
  );
  const [currency, setCurrency] = useState<string>(initialCurrency);
  const [fxRate, setFxRate] = useState<string>(() => {
    if (initialCurrency === "NOK") return "1";
    const rate = fxRates[initialCurrency];
    return rate ? String(rate) : "1";
  });
  const [fee, setFee] = useState<string>("0");
  const [note, setNote] = useState<string>("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Load accounts and fx rates if caller didn't supply them
  useEffect(() => {
    if (propAccounts && propAccounts.length > 0 && propFxRates) return;
    let active = true;
    fetch("/api/portfolio?range=1M")
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { accounts?: Account[]; fxRates?: { rates?: Record<string, number> } } | null) => {
        if (!active || !data) return;
        if (data.accounts) {
          setFetchedAccounts(data.accounts);
          setAccountId((prev) => {
            if (prev) return prev;
            const inv = data.accounts?.find((a) => a.category === "investment");
            return inv?.id ?? data.accounts?.[0]?.id ?? "";
          });
        }
        if (data.fxRates?.rates) {
          const rates = data.fxRates.rates;
          setFetchedFxRates(rates);
          setFxRate((prev) => {
            if (initialCurrency === "NOK") return "1";
            if (prev === "1" && rates[initialCurrency]) {
              return String(rates[initialCurrency]);
            }
            return prev;
          });
        }
      })
      .catch(() => {
        // Ignore silent fetch error; form remains usable
      });
    return () => {
      active = false;
    };
  }, [propAccounts, propFxRates, initialCurrency]);

  const effectiveAccountId = accountId || defaultAccountId;
  const isCashType = type === "deposit" || type === "withdrawal" || type === "interest";
  const isTradeLoggable = type === "buy" || type === "sell" || type === "opening_balance" || type === "dividend";

  const handleTypeChange = (nextType: TransactionType) => {
    setType(nextType);
    if (nextType === "deposit" || nextType === "withdrawal" || nextType === "interest") {
      if (!lockTicker) setTicker("CASH");
      setShares("1");
      setCurrency("NOK");
      setFxRate("1");
    } else if (ticker === "CASH" && !lockTicker) {
      setTicker(defaultTicker?.toUpperCase() ?? "");
    }
  };

  const handleCurrencyChange = (nextCurr: string) => {
    setCurrency(nextCurr);
    if (nextCurr === "NOK") {
      setFxRate("1");
    } else if (fxRates[nextCurr]) {
      setFxRate(String(fxRates[nextCurr]));
    }
  };

  const handleTickerChange = (val: string) => {
    const upper = val.toUpperCase();
    setTicker(upper);
    const match = propCompanies?.find((c) => c.ticker.toUpperCase() === upper);
    if (match) {
      handleCurrencyChange(match.currency);
      if (match.price && match.price > 0 && !price) {
        setPrice(String(match.price));
      }
    }
  };

  const parsedShares = Number(shares.replace(",", "."));
  const parsedPrice = Number(price.replace(",", "."));
  const parsedFx = Number(fxRate.replace(",", "."));
  const parsedFee = Number(fee.replace(",", ".")) || 0;

  const estimatedLocal =
    Number.isFinite(parsedShares) && Number.isFinite(parsedPrice)
      ? parsedShares * parsedPrice
      : null;
  const estimatedNok =
    estimatedLocal !== null && Number.isFinite(parsedFx)
      ? estimatedLocal * parsedFx + parsedFee
      : null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!effectiveAccountId) {
      setErrorMsg("Velg en konto.");
      return;
    }

    const finalTicker = isCashType ? "CASH" : ticker.trim().toUpperCase();
    if (!finalTicker) {
      setErrorMsg("Ticker er påkrevd.");
      return;
    }

    const finalShares = isCashType ? 1 : parsedShares;
    if (!Number.isFinite(finalShares) || finalShares < 0) {
      setErrorMsg("Oppgi gyldig antall aksjer.");
      return;
    }

    if (!Number.isFinite(parsedPrice) || parsedPrice < 0) {
      setErrorMsg("Oppgi gyldig kurs eller beløp.");
      return;
    }

    if (!Number.isFinite(parsedFx) || parsedFx <= 0) {
      setErrorMsg("Valutakurs må være større enn 0.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          date,
          account_id: effectiveAccountId,
          ticker: finalTicker,
          type,
          shares: finalShares,
          price: parsedPrice,
          currency,
          fx_rate: parsedFx,
          fee: parsedFee,
          note: note.trim(),
        }),
      });

      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        thesisUpdated?: boolean;
      };

      if (!res.ok) {
        setErrorMsg(body.error ?? "Kunne ikke lagre transaksjon.");
        return;
      }

      toast.success(
        "Transaksjon registrert",
        body.thesisUpdated
          ? `${finalTicker} er lagret og begrunnelsen er logget i thesis.md.`
          : `${finalTicker} er lagt til i transactions.csv.`
      );
      bumpDataVersion();
      onSuccess?.();
      onClose();
    } catch {
      setErrorMsg("Nettverksfeil ved lagring av transaksjon.");
    } finally {
      setSubmitting(false);
    }
  };

  const inputClass =
    "w-full h-9 px-2.5 rounded-[6px] bg-control border border-hairline text-[13px] text-primary placeholder:text-muted focus:outline-none focus:border-accent tabular-nums-lining";
  const labelClass = "block text-[11.5px] font-medium text-secondary mb-1";

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label htmlFor="tx-type" className={labelClass}>
            Transaksjonstype
          </label>
          <select
            id="tx-type"
            value={type}
            onChange={(e) => handleTypeChange(e.target.value as TransactionType)}
            className={inputClass}
          >
            {TRANSACTION_TYPES.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="tx-date" className={labelClass}>
            Dato
          </label>
          <input
            id="tx-date"
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            required
            className={inputClass}
          />
        </div>

        <div>
          <label htmlFor="tx-account" className={labelClass}>
            Konto
          </label>
          <select
            id="tx-account"
            value={effectiveAccountId}
            onChange={(e) => setAccountId(e.target.value)}
            required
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
          <label htmlFor="tx-ticker" className={labelClass}>
            Ticker
          </label>
          <input
            id="tx-ticker"
            type="text"
            list="trade-company-options"
            value={isCashType ? "CASH" : ticker}
            onChange={(e) => handleTickerChange(e.target.value)}
            disabled={lockTicker || isCashType}
            placeholder="f.eks. EQNR.OL eller MSFT"
            required
            className={`${inputClass} uppercase font-medium disabled:opacity-60`}
          />
          {propCompanies && propCompanies.length > 0 && (
            <datalist id="trade-company-options">
              {propCompanies.map((c) => (
                <option key={c.ticker} value={c.ticker}>
                  {c.name}
                </option>
              ))}
            </datalist>
          )}
        </div>

        {!isCashType && (
          <div>
            <label htmlFor="tx-shares" className={labelClass}>
              Antall aksjer
            </label>
            <input
              id="tx-shares"
              type="number"
              step="any"
              min="0"
              value={shares}
              onChange={(e) => setShares(e.target.value)}
              placeholder="f.eks. 50"
              required
              className={inputClass}
            />
          </div>
        )}

        <div>
          <label htmlFor="tx-price" className={labelClass}>
            {isCashType
              ? "Beløp"
              : type === "dividend"
                ? "Utbytte per aksje"
                : "Kurs per aksje"}
          </label>
          <input
            id="tx-price"
            type="number"
            step="any"
            min="0"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
            placeholder="f.eks. 275.50"
            required
            className={inputClass}
          />
        </div>

        <div>
          <label htmlFor="tx-currency" className={labelClass}>
            Valuta
          </label>
          <select
            id="tx-currency"
            value={currency}
            onChange={(e) => handleCurrencyChange(e.target.value)}
            className={inputClass}
          >
            {CURRENCIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label htmlFor="tx-fx" className={labelClass}>
              FX til NOK
            </label>
            <input
              id="tx-fx"
              type="number"
              step="any"
              min="0.0001"
              value={fxRate}
              onChange={(e) => setFxRate(e.target.value)}
              required
              className={inputClass}
            />
          </div>
          <div>
            <label htmlFor="tx-fee" className={labelClass}>
              Kurtasje (NOK)
            </label>
            <input
              id="tx-fee"
              type="number"
              step="any"
              min="0"
              value={fee}
              onChange={(e) => setFee(e.target.value)}
              className={inputClass}
            />
          </div>
        </div>
      </div>

      {/* Begrunnelse field — auto-logged to thesis.md */}
      <div>
        <label htmlFor="tx-note" className={labelClass}>
          Begrunnelse{" "}
          <span className="font-normal text-muted">
            {isTradeLoggable
              ? "(valgfritt — auto-logges i selskapets beslutningslogg i thesis.md)"
              : "(valgfritt notat)"}
          </span>
        </label>
        <textarea
          id="tx-note"
          rows={3}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Hvorfor gjør du denne handelen? F.eks. «Øker ved kurs under kjøpstrigger og 25 % sikkerhetsmargin.»"
          className="w-full px-2.5 py-2 rounded-[6px] bg-control border border-hairline text-[13px] text-primary placeholder:text-muted focus:outline-none focus:border-accent resize-y"
        />
      </div>

      {/* Live estimate strip */}
      {estimatedNok !== null && estimatedNok > 0 && (
        <div className="flex items-center justify-between px-3 py-2 rounded-[6px] bg-canvas border border-hairline text-[12px] tabular-nums-lining">
          <span className="text-secondary">Beregnet totalbeløp inkl. kurtasje</span>
          <div className="flex items-center gap-2 font-medium text-primary">
            {currency !== "NOK" && estimatedLocal !== null && (
              <span className="text-secondary">{formatCurrency(estimatedLocal, currency, 2)}</span>
            )}
            <span>{formatNOK(estimatedNok, 0)}</span>
          </div>
        </div>
      )}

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
          Registrer transaksjon
        </Button>
      </div>
    </form>
  );
}

export function TradeModal(props: TradeModalProps) {
  const { open, onClose, ...rest } = props;
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Registrer handel eller transaksjon"
      subtitle="Lagres direkte i transactions.csv — begrunnelse logges automatisk i thesis.md"
      size="md"
    >
      {open && <TradeFormInner onClose={onClose} {...rest} />}
    </Modal>
  );
}
