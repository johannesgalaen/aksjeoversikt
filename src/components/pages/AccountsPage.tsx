"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowDown,
  ArrowDownUp,
  ArrowUp,
  ArrowUpDown,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Percent,
  Plus,
  Scale,
  Search,
  Trash2,
  Upload,
} from "lucide-react";
import { PageContainer } from "@/components/shell";
import {
  Badge,
  Button,
  Card,
  CardSkeleton,
  EmptyState,
  Modal,
  PrivacyValue,
  TableSkeleton,
  formatCurrency,
  formatNOK,
  formatNumber,
  formatPercent,
} from "@/components/ui";
import {
  NordnetImportModal,
  TradeModal,
  formatShortDate,
  formatSignedNOK,
  getTransactionTypeLabel,
  getTransactionTypeVariant,
  type TradeCompanyOption,
} from "@/components/shared";
import { useAppState } from "@/contexts/AppStateContext";
import { useToast } from "@/contexts/ToastContext";
import type {
  Account,
  AccountCategory,
  AccountSummary,
  CompanyOverviewItem,
  DataSourceBadge,
  PortfolioResponse,
  SavingsEventInput,
  Transaction,
  TransactionType,
} from "@/lib/types";

interface TransactionsApiResponse {
  dataSource: DataSourceBadge;
  transactions: Transaction[];
  accounts: Account[];
}

interface CompaniesApiResponse {
  dataSource: DataSourceBadge;
  companies: CompanyOverviewItem[];
}

type SavingsModalMode = "transaction" | "rate_change" | "reconcile_interest";

interface ActiveSavingsModal {
  account: AccountSummary;
  mode: SavingsModalMode;
}

type TxSortKey = "date" | "account" | "type" | "ticker" | "shares" | "price" | "totalNok" | "fee";

function CreateAccountForm({
  defaultCategory,
  onClose,
}: {
  defaultCategory: AccountCategory;
  onClose: () => void;
}) {
  const { bumpDataVersion } = useAppState();
  const toast = useToast();

  const todayIso = new Date().toISOString().slice(0, 10);
  const [category, setCategory] = useState<AccountCategory>(defaultCategory);
  const [name, setName] = useState("");
  const [provider, setProvider] = useState(defaultCategory === "savings" ? "SpareBank 1" : "Nordnet");
  const [type, setType] = useState<string>(defaultCategory === "savings" ? "BSU" : "ASK");
  const [currency, setCurrency] = useState("NOK");
  const [initialBalance, setInitialBalance] = useState("");
  const [openingDate, setOpeningDate] = useState(todayIso);
  const [interestRatePct, setInterestRatePct] = useState(defaultCategory === "savings" ? "5.0" : "");
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleCategoryChange = (next: AccountCategory) => {
    setCategory(next);
    if (next === "savings") {
      setType("BSU");
      if (!provider || provider === "Nordnet") setProvider("SpareBank 1");
      if (!interestRatePct) setInterestRatePct("5.0");
    } else {
      setType("ASK");
      if (!provider || provider === "SpareBank 1") setProvider("Nordnet");
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!name.trim()) {
      setErrorMsg("Kontonavn er påkrevd.");
      return;
    }
    if (!provider.trim()) {
      setErrorMsg("Bank eller megler er påkrevd.");
      return;
    }

    const parsedBal = initialBalance.trim()
      ? Number(initialBalance.replace(",", "."))
      : 0;
    if (!Number.isFinite(parsedBal) || parsedBal < 0) {
      setErrorMsg("Startsaldo må være 0 eller større.");
      return;
    }

    let parsedRate: number | null = null;
    if (category === "savings") {
      const r = Number(interestRatePct.replace(",", "."));
      if (!Number.isFinite(r) || r < 0 || r > 20) {
        setErrorMsg("Rentesats må være mellom 0 % og 20 %.");
        return;
      }
      parsedRate = r;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          provider: provider.trim(),
          type: type.trim(),
          category,
          currency,
          initial_balance: parsedBal,
          opening_date: openingDate,
          interest_rate_pct: parsedRate,
        }),
      });

      const body = (await res.json().catch(() => ({}))) as {
        account?: Account;
        error?: string;
      };
      if (!res.ok) {
        setErrorMsg(body.error ?? "Kunne ikke opprette konto.");
        return;
      }

      toast.success(
        "Konto opprettet",
        `${body.account?.name ?? name.trim()} er lagt til i accounts.yaml${
          category === "savings" && parsedBal > 0 ? " og avstemt mot logg" : ""
        }.`
      );
      bumpDataVersion();
      onClose();
    } catch {
      setErrorMsg("Nettverksfeil ved oppretting av konto.");
    } finally {
      setSubmitting(false);
    }
  };

  const inputClass =
    "w-full h-9 px-2.5 rounded-[6px] bg-control border border-hairline text-[13px] text-primary placeholder:text-muted focus:outline-none focus:border-accent tabular-nums-lining";
  const labelClass = "block text-[11.5px] font-medium text-secondary mb-1";

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div>
        <span className={labelClass}>Kontokategori</span>
        <div
          role="group"
          aria-label="Velg kontokategori"
          className="inline-flex w-full p-0.5 rounded-[6px] bg-control border border-hairline text-[12.5px] font-medium"
        >
          <button
            type="button"
            onClick={() => handleCategoryChange("savings")}
            className={`flex-1 h-8 rounded-[4px] transition-colors cursor-pointer ${
              category === "savings"
                ? "bg-control-active text-primary border border-hairline"
                : "text-secondary hover:text-primary border border-transparent"
            }`}
          >
            Sparing &amp; kontanter (BSU / Høyrente)
          </button>
          <button
            type="button"
            onClick={() => handleCategoryChange("investment")}
            className={`flex-1 h-8 rounded-[4px] transition-colors cursor-pointer ${
              category === "investment"
                ? "bg-control-active text-primary border border-hairline"
                : "text-secondary hover:text-primary border border-transparent"
            }`}
          >
            Investeringskonto (ASK / AF / IKZ)
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label htmlFor="create-acc-name" className={labelClass}>
            Kontonavn
          </label>
          <input
            id="create-acc-name"
            data-testid="create-account-name"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={category === "savings" ? "f.eks. BSU DNB eller Sparekonto" : "f.eks. Nordnet IKZ"}
            required
            autoFocus
            className={inputClass}
          />
        </div>

        <div>
          <label htmlFor="create-acc-provider" className={labelClass}>
            Bank / Tilbyder
          </label>
          <input
            id="create-acc-provider"
            data-testid="create-account-provider"
            type="text"
            value={provider}
            onChange={(e) => setProvider(e.target.value)}
            placeholder="f.eks. DNB, Bulder Bank, Nordnet"
            required
            className={inputClass}
          />
        </div>

        <div>
          <label htmlFor="create-acc-type" className={labelClass}>
            Kontotype
          </label>
          <select
            id="create-acc-type"
            data-testid="create-account-type"
            value={type}
            onChange={(e) => setType(e.target.value)}
            className={inputClass}
          >
            {category === "savings" ? (
              <>
                <option value="BSU">BSU</option>
                <option value="SAVINGS">Høyrentekonto (SAVINGS)</option>
                <option value="OTHER">Annen sparekonto</option>
              </>
            ) : (
              <>
                <option value="ASK">Aksjesparekonto (ASK)</option>
                <option value="AF">Aksje- og fondskonto (AF)</option>
                <option value="IKZ">Investeringskonto Zero (IKZ)</option>
                <option value="OTHER">Annen investeringskonto</option>
              </>
            )}
          </select>
        </div>

        <div>
          <label htmlFor="create-acc-balance" className={labelClass}>
            Startsaldo ({currency})
          </label>
          <input
            id="create-acc-balance"
            data-testid="create-account-balance"
            type="number"
            step="any"
            min="0"
            value={initialBalance}
            onChange={(e) => setInitialBalance(e.target.value)}
            placeholder="0"
            className={inputClass}
          />
        </div>

        <div>
          <label htmlFor="create-acc-date" className={labelClass}>
            Åpningsdato
          </label>
          <input
            id="create-acc-date"
            data-testid="create-account-date"
            type="date"
            value={openingDate}
            onChange={(e) => setOpeningDate(e.target.value)}
            required
            className={inputClass}
          />
        </div>

        {category === "savings" ? (
          <div>
            <label htmlFor="create-acc-rate" className={labelClass}>
              Rentesats (0–20 %)
            </label>
            <input
              id="create-acc-rate"
              data-testid="create-account-rate"
              type="number"
              step="0.05"
              min="0"
              max="20"
              value={interestRatePct}
              onChange={(e) => setInterestRatePct(e.target.value)}
              required
              className={inputClass}
            />
          </div>
        ) : (
          <div>
            <label htmlFor="create-acc-currency" className={labelClass}>
              Valuta
            </label>
            <select
              id="create-acc-currency"
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
              className={inputClass}
            >
              <option value="NOK">NOK</option>
              <option value="USD">USD</option>
              <option value="EUR">EUR</option>
              <option value="SEK">SEK</option>
              <option value="DKK">DKK</option>
            </select>
          </div>
        )}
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
          type="submit"
          variant="primary"
          data-testid="confirm-create-account-btn"
          loading={submitting}
        >
          Opprett konto
        </Button>
      </div>
    </form>
  );
}

function SavingsEventForm({
  account,
  mode,
  onClose,
}: {
  account: AccountSummary;
  mode: SavingsModalMode;
  onClose: () => void;
}) {
  const { bumpDataVersion } = useAppState();
  const toast = useToast();

  const metrics = account.savingsMetrics;
  const todayIso = new Date().toISOString().slice(0, 10);

  const [txType, setTxType] = useState<"deposit" | "withdrawal" | "opening_balance">("deposit");
  const [date, setDate] = useState(todayIso);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [ratePct, setRatePct] = useState(
    String(metrics?.currentRatePct ?? account.interest_rate_pct ?? 4.5)
  );

  const expectedAccrued = metrics?.accruedInterestUnreconciledNok ?? 0;
  const [actualInterest, setActualInterest] = useState(
    expectedAccrued > 0 ? String(Number(expectedAccrued.toFixed(2))) : ""
  );

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const parsedActual = Number(actualInterest.replace(",", "."));
  const reconcileDiff = Number.isFinite(parsedActual) ? parsedActual - expectedAccrued : null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    let payload: SavingsEventInput;
    if (mode === "transaction") {
      const parsedAmount = Number(amount.replace(",", "."));
      if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
        setErrorMsg("Beløpet må være større enn 0.");
        return;
      }
      payload = {
        action: "transaction",
        type: txType,
        date,
        amount: parsedAmount,
        note: note.trim() || undefined,
      };
    } else if (mode === "rate_change") {
      const parsedRate = Number(ratePct.replace(",", "."));
      if (!Number.isFinite(parsedRate) || parsedRate < 0 || parsedRate > 20) {
        setErrorMsg("Rentesats må være mellom 0 % og 20 %.");
        return;
      }
      payload = {
        action: "rate_change",
        effective_date: date,
        rate_pct: parsedRate,
        note: note.trim() || undefined,
      };
    } else {
      if (!Number.isFinite(parsedActual) || parsedActual < 0) {
        setErrorMsg("Oppgi gyldig rentebeløp fra banken (≥ 0 kr).");
        return;
      }
      payload = {
        action: "reconcile_interest",
        date,
        actual_interest_nok: parsedActual,
        note: note.trim() || undefined,
      };
    }

    setSubmitting(true);
    try {
      const res = await fetch(
        `/api/accounts/${encodeURIComponent(account.id)}/savings-event`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }
      );

      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        bsuYearlyLimitWarning?: boolean;
      };

      if (!res.ok) {
        setErrorMsg(body.error ?? "Kunne ikke lagre hendelsen på sparekontoen.");
        return;
      }

      if (mode === "transaction") {
        toast.success(
          "Sparekonto oppdatert",
          body.bsuYearlyLimitWarning
            ? "Registrert — merk at årlige BSU-innskudd nå overstiger 27 500 kr."
            : `${account.name} oppdatert i transactions.csv og accounts.yaml.`
        );
      } else if (mode === "rate_change") {
        toast.success(
          "Renteendring lagret",
          `Ny sats ${formatPercent(Number(ratePct.replace(",", ".")), 2)} fra ${formatShortDate(date)}.`
        );
      } else {
        toast.success(
          "Rente avstemt",
          `${formatNOK(parsedActual, 0)} bokført som renteutbetaling uten dobbelttelling.`
        );
      }

      bumpDataVersion();
      onClose();
    } catch {
      setErrorMsg("Nettverksfeil ved lagring til sparekonto.");
    } finally {
      setSubmitting(false);
    }
  };

  const inputClass =
    "w-full h-9 px-2.5 rounded-[6px] bg-control border border-hairline text-[13px] text-primary placeholder:text-muted focus:outline-none focus:border-accent tabular-nums-lining";
  const labelClass = "block text-[11.5px] font-medium text-secondary mb-1";

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {mode === "transaction" && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="sav-tx-type" className={labelClass}>
                Hendelsestype
              </label>
              <select
                id="sav-tx-type"
                value={txType}
                onChange={(e) =>
                  setTxType(e.target.value as "deposit" | "withdrawal" | "opening_balance")
                }
                className={inputClass}
              >
                <option value="deposit">Innskudd</option>
                <option value="withdrawal">Uttak</option>
                <option value="opening_balance">Åpningsbalanse</option>
              </select>
            </div>
            <div>
              <label htmlFor="sav-tx-date" className={labelClass}>
                Dato
              </label>
              <input
                id="sav-tx-date"
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                required
                className={inputClass}
              />
            </div>
          </div>

          <div>
            <label htmlFor="sav-tx-amount" className={labelClass}>
              Beløp ({account.currency})
            </label>
            <input
              id="sav-tx-amount"
              type="number"
              step="any"
              min="0.01"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="f.eks. 5000"
              required
              autoFocus
              className={inputClass}
            />
            <p className="text-[11.5px] text-muted mt-1">
              Nåværende saldo: {formatNOK(account.cashNok, 0)}. Innskudd og uttak teller aldri som avkastning (TWR).
            </p>
          </div>
        </>
      )}

      {mode === "rate_change" && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label htmlFor="sav-rate-date" className={labelClass}>
              Gjelder fra dato (påkrevd)
            </label>
            <input
              id="sav-rate-date"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              required
              className={inputClass}
            />
          </div>
          <div>
            <label htmlFor="sav-rate-pct" className={labelClass}>
              Ny årsrente (0–20 %)
            </label>
            <input
              id="sav-rate-pct"
              type="number"
              step="0.05"
              min="0"
              max="20"
              value={ratePct}
              onChange={(e) => setRatePct(e.target.value)}
              required
              autoFocus
              className={inputClass}
            />
          </div>
        </div>
      )}

      {mode === "reconcile_interest" && (
        <div className="space-y-3">
          <div className="rounded-[6px] bg-canvas border border-hairline p-3 grid grid-cols-2 gap-3 text-[12px] tabular-nums-lining">
            <div>
              <div className="text-secondary">Beregnet uavstemt rente</div>
              <div className="text-[15px] font-semibold text-primary mt-0.5">
                {formatNOK(expectedAccrued, 2)}
              </div>
              <div className="text-[11px] text-muted mt-0.5">
                Siden {formatShortDate(metrics?.lastReconciledDate ?? account.opening_date)}
              </div>
            </div>
            <div>
              <div className="text-secondary">Avvik mot bankens tall</div>
              <div
                className={`text-[15px] font-semibold mt-0.5 ${
                  reconcileDiff === null
                    ? "text-muted"
                    : Math.abs(reconcileDiff) < 5
                      ? "text-accent-text"
                      : "text-warning"
                }`}
              >
                {reconcileDiff !== null ? formatSignedNOK(reconcileDiff, 2) : "–"}
              </div>
              <div className="text-[11px] text-muted mt-0.5">
                Nullstiller uavstemt rente uten dobbelttelling
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="sav-rec-date" className={labelClass}>
                Utbetalingsdato / avstemmingsdato
              </label>
              <input
                id="sav-rec-date"
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                required
                className={inputClass}
              />
            </div>
            <div>
              <label htmlFor="sav-rec-amount" className={labelClass}>
                Faktisk utbetalt rente fra banken (NOK)
              </label>
              <input
                id="sav-rec-amount"
                type="number"
                step="0.01"
                min="0"
                value={actualInterest}
                onChange={(e) => setActualInterest(e.target.value)}
                required
                autoFocus
                className={inputClass}
              />
            </div>
          </div>
        </div>
      )}

      <div>
        <label htmlFor="sav-note" className={labelClass}>
          Notat (valgfritt)
        </label>
        <input
          id="sav-note"
          type="text"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder={
            mode === "rate_change"
              ? "F.eks. Norges Bank renteendring"
              : mode === "reconcile_interest"
                ? "F.eks. Årsoppgave rente 2026"
                : "F.eks. Månedlig sparing"
          }
          className={inputClass}
        />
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
          {mode === "transaction"
            ? "Registrer overføring"
            : mode === "rate_change"
              ? "Lagre ny rente"
              : "Bekreft renteavstemming"}
        </Button>
      </div>
    </form>
  );
}

export function AccountsPage() {
  const { dataVersion, bumpDataVersion } = useAppState();
  const toast = useToast();

  const [portfolio, setPortfolio] = useState<PortfolioResponse | null>(null);
  const [txData, setTxData] = useState<TransactionsApiResponse | null>(null);
  const [companies, setCompanies] = useState<TradeCompanyOption[]>([]);
  const [error, setError] = useState<string | null>(null);

  const [isTradeOpen, setIsTradeOpen] = useState(false);
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [createAccountCategory, setCreateAccountCategory] = useState<AccountCategory | null>(null);
  const [savingsModal, setSavingsModal] = useState<ActiveSavingsModal | null>(null);
  const [expandedRateHistory, setExpandedRateHistory] = useState<Record<string, boolean>>({});

  // Delete account modal state
  const [deleteAccountTarget, setDeleteAccountTarget] = useState<AccountSummary | null>(null);
  const [deleteAccountNeedsForce, setDeleteAccountNeedsForce] = useState(false);
  const [deleteAccountConflictMsg, setDeleteAccountConflictMsg] = useState<string | null>(null);
  const [deletingAccount, setDeletingAccount] = useState(false);

  // Transaction filters, sorting & multi-select deletion
  const [accountFilter, setAccountFilter] = useState<string>("all");
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [tickerSearch, setTickerSearch] = useState<string>("");
  const [txSortKey, setTxSortKey] = useState<TxSortKey>("date");
  const [txSortDir, setTxSortDir] = useState<"asc" | "desc">("desc");
  const [selectedTxIds, setSelectedTxIds] = useState<Record<string, boolean>>({});
  const [deleteTxTargets, setDeleteTxTargets] = useState<Transaction[] | null>(null);
  const [deletingTxs, setDeletingTxs] = useState(false);
  const [deleteTxError, setDeleteTxError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();

    Promise.all([
      fetch("/api/portfolio?range=1M", { signal: controller.signal }).then(async (res) => {
        if (!res.ok) throw new Error("Kunne ikke laste kontodata.");
        return res.json() as Promise<PortfolioResponse>;
      }),
      fetch("/api/transactions", { signal: controller.signal }).then(async (res) => {
        if (!res.ok) throw new Error("Kunne ikke laste transaksjoner.");
        return res.json() as Promise<TransactionsApiResponse>;
      }),
      fetch("/api/companies", { signal: controller.signal }).then(async (res) => {
        if (!res.ok) return { companies: [] } as Pick<CompaniesApiResponse, "companies">;
        return res.json() as Promise<CompaniesApiResponse>;
      }),
    ])
      .then(([pData, tData, cData]) => {
        setPortfolio(pData);
        setTxData(tData);
        setCompanies(
          cData.companies.map((c) => ({
            ticker: c.company.ticker,
            name: c.company.name,
            currency: c.company.currency,
            price: c.quote.price,
          }))
        );
        setError(null);
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError(err instanceof Error ? err.message : "Nettverksfeil ved lasting av kontoer.");
      });

    return () => controller.abort();
  }, [dataVersion]);

  const accountNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const acc of portfolio?.accounts ?? txData?.accounts ?? []) {
      map.set(acc.id, acc.name);
    }
    return map;
  }, [portfolio, txData]);

  const investmentAccounts = useMemo(
    () => (portfolio?.accounts ?? []).filter((a) => a.category === "investment"),
    [portfolio]
  );

  const savingsAccounts = useMemo(
    () => (portfolio?.accounts ?? []).filter((a) => a.category === "savings"),
    [portfolio]
  );

  const filteredAndSortedTransactions = useMemo(() => {
    const list = txData?.transactions ?? [];
    const q = tickerSearch.trim().toLowerCase();

    const filtered = list.filter((tx) => {
      if (accountFilter !== "all" && tx.account_id !== accountFilter) return false;
      if (typeFilter !== "all" && tx.type !== typeFilter) return false;
      if (!q) return true;
      return (
        tx.ticker.toLowerCase().includes(q) ||
        tx.note.toLowerCase().includes(q) ||
        (accountNameById.get(tx.account_id) ?? tx.account_id).toLowerCase().includes(q)
      );
    });

    return [...filtered].sort((a, b) => {
      let cmp = 0;
      switch (txSortKey) {
        case "date":
          cmp = a.date.localeCompare(b.date);
          break;
        case "account":
          cmp = (accountNameById.get(a.account_id) ?? a.account_id).localeCompare(
            accountNameById.get(b.account_id) ?? b.account_id,
            "nb"
          );
          break;
        case "type":
          cmp = a.type.localeCompare(b.type);
          break;
        case "ticker":
          cmp = a.ticker.localeCompare(b.ticker);
          break;
        case "shares":
          cmp = a.shares - b.shares;
          break;
        case "price":
          cmp = a.price - b.price;
          break;
        case "totalNok":
          cmp = a.shares * a.price * a.fx_rate - b.shares * b.price * b.fx_rate;
          break;
        case "fee":
          cmp = a.fee - b.fee;
          break;
      }
      return txSortDir === "asc" ? cmp : -cmp;
    });
  }, [txData, accountFilter, typeFilter, tickerSearch, accountNameById, txSortKey, txSortDir]);

  const selectedVisibleTxs = useMemo(
    () => filteredAndSortedTransactions.filter((tx) => Boolean(selectedTxIds[tx.id])),
    [filteredAndSortedTransactions, selectedTxIds]
  );

  const allVisibleSelected =
    filteredAndSortedTransactions.length > 0 &&
    selectedVisibleTxs.length === filteredAndSortedTransactions.length;

  const toggleSelectAllVisible = () => {
    if (allVisibleSelected) {
      setSelectedTxIds((prev) => {
        const next = { ...prev };
        for (const tx of filteredAndSortedTransactions) delete next[tx.id];
        return next;
      });
    } else {
      setSelectedTxIds((prev) => {
        const next = { ...prev };
        for (const tx of filteredAndSortedTransactions) next[tx.id] = true;
        return next;
      });
    }
  };

  const handleTxSort = (key: TxSortKey) => {
    if (txSortKey === key) {
      setTxSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setTxSortKey(key);
      setTxSortDir(key === "date" || key === "totalNok" ? "desc" : "asc");
    }
  };

  const renderSortIcon = (key: TxSortKey) => {
    if (txSortKey !== key) {
      return <ArrowUpDown className="h-3 w-3 text-muted/60" strokeWidth={1.5} />;
    }
    return txSortDir === "asc" ? (
      <ArrowUp className="h-3 w-3 text-accent-text" strokeWidth={1.8} />
    ) : (
      <ArrowDown className="h-3 w-3 text-accent-text" strokeWidth={1.8} />
    );
  };

  const handleDeleteAccount = async (force: boolean) => {
    if (!deleteAccountTarget) return;
    setDeletingAccount(true);
    setDeleteAccountConflictMsg(null);
    try {
      const res = await fetch(
        `/api/accounts/${encodeURIComponent(deleteAccountTarget.id)}${
          force ? "?force=true" : ""
        }`,
        { method: "DELETE" }
      );
      const body = (await res.json().catch(() => ({}))) as {
        deletedTransactionsCount?: number;
        error?: string;
      };

      if (res.status === 409 && !force) {
        setDeleteAccountNeedsForce(true);
        setDeleteAccountConflictMsg(
          body.error ??
            "Kontoen har tilknyttede transaksjoner. Bekreft nedenfor hvis du vil slette både kontoen og tilhørende transaksjoner."
        );
        return;
      }

      if (!res.ok) {
        setDeleteAccountConflictMsg(body.error ?? "Kunne ikke slette kontoen.");
        return;
      }

      toast.success(
        "Konto slettet",
        `${deleteAccountTarget.name} er fjernet${
          body.deletedTransactionsCount
            ? ` sammen med ${body.deletedTransactionsCount} transaksjoner`
            : ""
        }.`
      );
      setDeleteAccountTarget(null);
      setDeleteAccountNeedsForce(false);
      bumpDataVersion();
    } catch {
      setDeleteAccountConflictMsg("Nettverksfeil ved sletting av konto.");
    } finally {
      setDeletingAccount(false);
    }
  };

  const handleConfirmDeleteTransactions = async () => {
    if (!deleteTxTargets || deleteTxTargets.length === 0) return;
    setDeletingTxs(true);
    setDeleteTxError(null);
    try {
      let res: Response;
      if (deleteTxTargets.length === 1) {
        res = await fetch(
          `/api/transactions/${encodeURIComponent(deleteTxTargets[0].id)}`,
          { method: "DELETE" }
        );
      } else {
        res = await fetch("/api/transactions", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ids: deleteTxTargets.map((t) => t.id) }),
        });
      }

      const body = (await res.json().catch(() => ({}))) as {
        deletedCount?: number;
        deletedIds?: string[];
        error?: string;
      };

      if (!res.ok) {
        setDeleteTxError(body.error ?? "Kunne ikke slette transaksjoner.");
        return;
      }

      const removedIds = new Set(body.deletedIds ?? deleteTxTargets.map((t) => t.id));
      setSelectedTxIds((prev) => {
        const next = { ...prev };
        for (const id of removedIds) delete next[id];
        return next;
      });
      setDeleteTxTargets(null);
      toast.success(
        "Transaksjoner slettet",
        `${body.deletedCount ?? deleteTxTargets.length} transaksjon${
          (body.deletedCount ?? deleteTxTargets.length) === 1 ? "" : "er"
        } slettet fra transactions.csv.`
      );
      bumpDataVersion();
    } catch {
      setDeleteTxError("Nettverksfeil ved sletting av transaksjoner.");
    } finally {
      setDeletingTxs(false);
    }
  };

  if (error && !portfolio) {
    return (
      <PageContainer>
        <Card>
          <EmptyState title="Kunne ikke laste kontoer & transaksjoner" description={error} />
        </Card>
      </PageContainer>
    );
  }

  if (!portfolio || !txData) {
    return (
      <PageContainer>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <CardSkeleton key={i} rows={3} />
          ))}
        </div>
        <TableSkeleton rows={6} cols={8} />
      </PageContainer>
    );
  }

  const savingsSummary = portfolio.savingsSummary;

  return (
    <PageContainer>
      {/* Top Action Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12.5px] text-secondary tabular-nums-lining">
          <span>
            Investering:{" "}
            <PrivacyValue className="font-semibold text-primary">
              {formatNOK(portfolio.summary.totalInvestmentValueNok, 0)}
            </PrivacyValue>
          </span>
          <span className="text-muted">·</span>
          <span>
            Sparing &amp; kontanter:{" "}
            <PrivacyValue className="font-semibold text-primary">
              {formatNOK(portfolio.summary.savingsCashNok, 0)}
            </PrivacyValue>
          </span>
          {savingsSummary.accruedInterestYtdNok > 0 && (
            <>
              <span className="text-muted">·</span>
              <span>
                Påløpt rente YTD:{" "}
                <PrivacyValue className="font-semibold text-accent-text">
                  +{formatNOK(savingsSummary.accruedInterestYtdNok, 0)}
                </PrivacyValue>
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            data-testid="import-nordnet-trigger"
            leftIcon={<Upload className="h-3.5 w-3.5" />}
            onClick={() => setIsImportOpen(true)}
          >
            Importer Nordnet CSV
          </Button>
          <Button
            variant="primary"
            size="sm"
            data-testid="register-trade-trigger"
            leftIcon={<Plus className="h-3.5 w-3.5" />}
            onClick={() => setIsTradeOpen(true)}
          >
            Registrer handel
          </Button>
        </div>
      </div>

      {/* Section 1: Investeringskontoer */}
      <section className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-baseline gap-2.5">
            <h2 className="text-[13.5px] font-semibold text-primary tracking-[-0.01em]">
              Investeringskontoer
            </h2>
            <span className="text-[11.5px] text-muted hidden sm:inline">
              Inngår i aksjevekter og aksjeporteføljens eksponering
            </span>
          </div>
          <Button
            size="xs"
            variant="secondary"
            data-testid="add-investment-account-btn"
            leftIcon={<Plus className="h-3 w-3" />}
            onClick={() => setCreateAccountCategory("investment")}
          >
            Ny investeringskonto
          </Button>
        </div>

        <div
          className={`grid grid-cols-1 md:grid-cols-2 ${
            investmentAccounts.length >= 3 ? "xl:grid-cols-3" : ""
          } gap-4`}
        >
          {investmentAccounts.map((acc) => (
            <Card
              key={acc.id}
              title={acc.name}
              subtitle={`${acc.provider} · ${acc.type}`}
              action={
                <div className="flex items-center gap-1.5">
                  <Badge variant="neutral">{acc.holdingsCount} aksjer</Badge>
                  <button
                    type="button"
                    title={`Slett konto ${acc.name}`}
                    aria-label={`Slett konto ${acc.name}`}
                    data-testid={`delete-account-${acc.id}`}
                    onClick={() => {
                      setDeleteAccountNeedsForce(false);
                      setDeleteAccountConflictMsg(null);
                      setDeleteAccountTarget(acc);
                    }}
                    className="p-1 rounded-[5px] text-muted hover:text-negative hover:bg-negative-soft transition-colors cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" strokeWidth={1.7} />
                  </button>
                </div>
              }
            >
              <div className="space-y-2.5">
                <div className="text-[20px] font-semibold text-primary tabular-nums-lining tracking-[-0.02em]">
                  <PrivacyValue>{formatNOK(acc.totalValueNok, 0)}</PrivacyValue>
                </div>
                <dl className="divide-y divide-divider text-[12.5px] tabular-nums-lining">
                  <div className="flex items-center justify-between py-1">
                    <dt className="text-secondary">Aksjeverdi</dt>
                    <dd className="font-medium text-primary">
                      <PrivacyValue>{formatNOK(acc.equityValueNok, 0)}</PrivacyValue>
                    </dd>
                  </div>
                  <div className="flex items-center justify-between py-1">
                    <dt className="text-secondary">Kontanter</dt>
                    <dd className="font-medium text-primary">
                      <PrivacyValue>{formatNOK(acc.cashNok, 0)}</PrivacyValue>
                    </dd>
                  </div>
                </dl>
              </div>
            </Card>
          ))}
        </div>
      </section>

      {/* Section 2: Sparing & kontanter (BSU / Høyrentekonto) */}
      <section className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-baseline gap-2.5">
            <h2 className="text-[13.5px] font-semibold text-primary tracking-[-0.01em]">
              Sparing &amp; kontanter (BSU &amp; Høyrentekonto)
            </h2>
            <span className="text-[11.5px] text-muted hidden sm:inline">
              Daglig renteberegning fra rentehistorikk · Holdes utenfor aksjevekter
            </span>
          </div>
          <Button
            size="xs"
            variant="primary"
            data-testid="add-savings-account-btn"
            leftIcon={<Plus className="h-3 w-3" />}
            onClick={() => setCreateAccountCategory("savings")}
          >
            Legg til BSU / Høyrentekonto
          </Button>
        </div>

        {savingsAccounts.length === 0 ? (
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-3 text-[12.5px] text-secondary">
              <span>Ingen BSU- eller høyrentekontoer lagt til ennå.</span>
              <Button
                size="xs"
                variant="secondary"
                leftIcon={<Plus className="h-3 w-3" />}
                onClick={() => setCreateAccountCategory("savings")}
              >
                Opprett sparekonto
              </Button>
            </div>
          </Card>
        ) : (
          <div
            className={`grid grid-cols-1 md:grid-cols-2 ${
              savingsAccounts.length >= 3 ? "xl:grid-cols-3" : ""
            } gap-4`}
          >
            {savingsAccounts.map((acc) => {
              const sm = acc.savingsMetrics;
              const rate = sm?.currentRatePct ?? acc.interest_rate_pct ?? null;
              const rateHistory = acc.rate_history ?? [];
              const isExpanded = Boolean(expandedRateHistory[acc.id]);
              const hasMismatch = sm && Math.abs(sm.balanceMismatchNok) >= 1;

              return (
                <Card
                  key={acc.id}
                  title={acc.name}
                  subtitle={`${acc.provider} · ${acc.type}${
                    acc.opening_date ? ` · Fra ${formatShortDate(acc.opening_date)}` : ""
                  }`}
                  action={
                    <div className="flex items-center gap-1.5">
                      {rate !== null && (
                        <Badge variant="positive">{formatPercent(rate, 2)} rente</Badge>
                      )}
                      <button
                        type="button"
                        title={`Slett konto ${acc.name}`}
                        aria-label={`Slett konto ${acc.name}`}
                        data-testid={`delete-account-${acc.id}`}
                        onClick={() => {
                          setDeleteAccountNeedsForce(false);
                          setDeleteAccountConflictMsg(null);
                          setDeleteAccountTarget(acc);
                        }}
                        className="p-1 rounded-[5px] text-muted hover:text-negative hover:bg-negative-soft transition-colors cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" strokeWidth={1.7} />
                      </button>
                    </div>
                  }
                >
                  <div className="space-y-3">
                    <div className="flex items-baseline justify-between gap-2">
                      <div className="text-[20px] font-semibold text-primary tabular-nums-lining tracking-[-0.02em]">
                        <PrivacyValue>{formatNOK(acc.cashNok, 0)}</PrivacyValue>
                      </div>
                      {sm && (
                        <span className="text-[11.5px] tabular-nums-lining">
                          {hasMismatch ? (
                            <span className="inline-flex items-center gap-1 text-warning font-medium">
                              <AlertTriangle className="h-3.5 w-3.5" />
                              <span>Avvik: {formatSignedNOK(sm.balanceMismatchNok, 0)}</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-accent-text">
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              <span>Avstemt mot logg</span>
                            </span>
                          )}
                        </span>
                      )}
                    </div>

                    {sm?.bsuYearlyLimitWarning && (
                      <div className="px-2.5 py-1.5 rounded-[5px] bg-warning-soft border border-warning/30 text-[11.5px] text-warning flex items-center gap-1.5">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                        <span>
                          BSU-innskudd i år ({formatNOK(sm.ytdDepositsNok, 0)}) overstiger 27 500 kr.
                        </span>
                      </div>
                    )}

                    <dl className="divide-y divide-divider text-[12px] tabular-nums-lining">
                      {sm && (
                        <>
                          <div className="flex items-center justify-between py-1">
                            <dt className="text-secondary">Påløpt rente YTD</dt>
                            <dd className="font-medium text-accent-text">
                              +<PrivacyValue>{formatNOK(sm.accruedInterestYtdNok, 0)}</PrivacyValue>
                            </dd>
                          </div>
                          <div className="flex items-center justify-between py-1">
                            <dt className="text-secondary">Uavstemt påløpt rente</dt>
                            <dd className="font-medium text-primary">
                              +
                              <PrivacyValue>
                                {formatNOK(sm.accruedInterestUnreconciledNok, 0)}
                              </PrivacyValue>
                            </dd>
                          </div>
                          <div className="flex items-center justify-between py-1">
                            <dt className="text-secondary">Estimert årsrente (run-rate)</dt>
                            <dd className="font-medium text-secondary">
                              <PrivacyValue>
                                {formatNOK(sm.annualInterestRunRateNok, 0)}
                              </PrivacyValue>
                            </dd>
                          </div>
                          <div className="flex items-center justify-between py-1">
                            <dt className="text-secondary">Sist avstemt</dt>
                            <dd className="text-secondary">
                              {formatShortDate(sm.lastReconciledDate)}
                            </dd>
                          </div>
                        </>
                      )}
                    </dl>

                    {rateHistory.length > 0 && (
                      <div className="pt-1 border-t border-divider">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedRateHistory((prev) => ({
                              ...prev,
                              [acc.id]: !prev[acc.id],
                            }))
                          }
                          className="w-full flex items-center justify-between text-[11.5px] font-medium text-secondary hover:text-primary py-1 cursor-pointer"
                        >
                          <span>Rentehistorikk ({rateHistory.length})</span>
                          {isExpanded ? (
                            <ChevronUp className="h-3.5 w-3.5" />
                          ) : (
                            <ChevronDown className="h-3.5 w-3.5" />
                          )}
                        </button>
                        {isExpanded && (
                          <ul className="mt-1 space-y-1 text-[11.5px] tabular-nums-lining">
                            {[...rateHistory]
                              .sort((a, b) => b.effective_date.localeCompare(a.effective_date))
                              .map((rh) => (
                                <li
                                  key={rh.effective_date}
                                  className="flex items-center justify-between gap-2 text-secondary"
                                >
                                  <span>
                                    {formatShortDate(rh.effective_date)}
                                    {rh.note ? ` · ${rh.note}` : ""}
                                  </span>
                                  <span className="font-medium text-primary">
                                    {formatPercent(rh.rate_pct, 2)}
                                  </span>
                                </li>
                              ))}
                          </ul>
                        )}
                      </div>
                    )}

                    {/* 3 Guided Savings Actions */}
                    <div className="pt-2 border-t border-divider flex flex-wrap items-center gap-1.5">
                      <Button
                        size="xs"
                        variant="secondary"
                        data-testid={`savings-tx-${acc.id}`}
                        leftIcon={<ArrowDownUp className="h-3 w-3" />}
                        onClick={() => setSavingsModal({ account: acc, mode: "transaction" })}
                      >
                        Innskudd / Uttak
                      </Button>
                      <Button
                        size="xs"
                        variant="secondary"
                        data-testid={`savings-rate-${acc.id}`}
                        leftIcon={<Percent className="h-3 w-3" />}
                        onClick={() => setSavingsModal({ account: acc, mode: "rate_change" })}
                      >
                        Endre rente
                      </Button>
                      <Button
                        size="xs"
                        variant="ghost"
                        data-testid={`savings-reconcile-${acc.id}`}
                        leftIcon={<Scale className="h-3 w-3" />}
                        onClick={() =>
                          setSavingsModal({ account: acc, mode: "reconcile_interest" })
                        }
                      >
                        Avstem rente
                      </Button>
                    </div>
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </section>

      {/* Section 3: Transaksjonshistorikk med multi-valg og sletting */}
      <Card
        title="Transaksjoner"
        subtitle={`${filteredAndSortedTransactions.length} av ${txData.transactions.length} transaksjoner fra transactions.csv`}
        action={
          <div className="flex flex-wrap items-center gap-2">
            {selectedVisibleTxs.length > 0 && (
              <Button
                size="sm"
                variant="danger"
                data-testid="delete-selected-txs-btn"
                leftIcon={<Trash2 className="h-3.5 w-3.5" />}
                onClick={() => {
                  setDeleteTxError(null);
                  setDeleteTxTargets(selectedVisibleTxs);
                }}
              >
                Slett valgte ({selectedVisibleTxs.length})
              </Button>
            )}

            <select
              value={accountFilter}
              onChange={(e) => setAccountFilter(e.target.value)}
              aria-label="Filtrer på konto"
              className="h-8 px-2.5 rounded-[6px] bg-control border border-hairline text-[12px] text-primary focus:outline-none focus:border-accent"
            >
              <option value="all">Alle kontoer</option>
              {portfolio.accounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.name}
                </option>
              ))}
            </select>

            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              aria-label="Filtrer på transaksjonstype"
              className="h-8 px-2.5 rounded-[6px] bg-control border border-hairline text-[12px] text-primary focus:outline-none focus:border-accent"
            >
              <option value="all">Alle typer</option>
              {(
                [
                  "buy",
                  "sell",
                  "opening_balance",
                  "dividend",
                  "deposit",
                  "withdrawal",
                  "interest",
                ] as TransactionType[]
              ).map((t) => (
                <option key={t} value={t}>
                  {getTransactionTypeLabel(t)}
                </option>
              ))}
            </select>

            <div className="relative">
              <Search
                className="h-3.5 w-3.5 text-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                strokeWidth={1.7}
              />
              <input
                type="text"
                value={tickerSearch}
                onChange={(e) => setTickerSearch(e.target.value)}
                placeholder="Søk ticker eller notat..."
                aria-label="Søk i transaksjoner"
                className="h-8 w-[170px] sm:w-[210px] pl-8 pr-2.5 rounded-[6px] bg-control border border-hairline text-[12px] text-primary placeholder:text-muted focus:outline-none focus:border-accent"
              />
            </div>
          </div>
        }
        noPadding
      >
        <div className="w-full overflow-x-auto">
          <table className="w-full border-collapse text-[12.5px] tabular-nums-lining">
            <thead>
              <tr className="border-b border-hairline text-secondary text-[11.5px]">
                <th className="px-3 py-2.5 w-9 text-center">
                  <input
                    type="checkbox"
                    aria-label="Velg alle synlige transaksjoner"
                    data-testid="tx-select-all"
                    checked={allVisibleSelected}
                    onChange={toggleSelectAllVisible}
                    className="rounded accent-accent cursor-pointer"
                  />
                </th>
                <th
                  onClick={() => handleTxSort("date")}
                  className="px-3 py-2.5 text-left font-medium whitespace-nowrap cursor-pointer hover:text-primary"
                >
                  <span className="inline-flex items-center gap-1">
                    Dato {renderSortIcon("date")}
                  </span>
                </th>
                <th
                  onClick={() => handleTxSort("account")}
                  className="px-3 py-2.5 text-left font-medium whitespace-nowrap cursor-pointer hover:text-primary"
                >
                  <span className="inline-flex items-center gap-1">
                    Konto {renderSortIcon("account")}
                  </span>
                </th>
                <th
                  onClick={() => handleTxSort("type")}
                  className="px-3 py-2.5 text-left font-medium whitespace-nowrap cursor-pointer hover:text-primary"
                >
                  <span className="inline-flex items-center gap-1">
                    Type {renderSortIcon("type")}
                  </span>
                </th>
                <th
                  onClick={() => handleTxSort("ticker")}
                  className="px-3 py-2.5 text-left font-medium whitespace-nowrap cursor-pointer hover:text-primary"
                >
                  <span className="inline-flex items-center gap-1">
                    Ticker {renderSortIcon("ticker")}
                  </span>
                </th>
                <th
                  onClick={() => handleTxSort("shares")}
                  className="px-3 py-2.5 text-right font-medium whitespace-nowrap cursor-pointer hover:text-primary"
                >
                  <span className="inline-flex items-center gap-1 flex-row-reverse">
                    Antall {renderSortIcon("shares")}
                  </span>
                </th>
                <th
                  onClick={() => handleTxSort("price")}
                  className="px-3 py-2.5 text-right font-medium whitespace-nowrap cursor-pointer hover:text-primary"
                >
                  <span className="inline-flex items-center gap-1 flex-row-reverse">
                    Kurs / Enhet {renderSortIcon("price")}
                  </span>
                </th>
                <th
                  onClick={() => handleTxSort("totalNok")}
                  className="px-3 py-2.5 text-right font-medium whitespace-nowrap cursor-pointer hover:text-primary"
                >
                  <span className="inline-flex items-center gap-1 flex-row-reverse">
                    Beløp (NOK) {renderSortIcon("totalNok")}
                  </span>
                </th>
                <th
                  onClick={() => handleTxSort("fee")}
                  className="px-3 py-2.5 text-right font-medium whitespace-nowrap cursor-pointer hover:text-primary"
                >
                  <span className="inline-flex items-center gap-1 flex-row-reverse">
                    Kurtasje {renderSortIcon("fee")}
                  </span>
                </th>
                <th className="px-3 py-2.5 text-left font-medium whitespace-nowrap">
                  Begrunnelse / Notat
                </th>
                <th className="px-3 py-2.5 w-10" aria-label="Handlinger" />
              </tr>
            </thead>
            <tbody className="divide-y divide-divider">
              {filteredAndSortedTransactions.length === 0 ? (
                <tr>
                  <td colSpan={11} className="px-4 py-8 text-center text-secondary text-[13px]">
                    Ingen transaksjoner matcher filteret.
                  </td>
                </tr>
              ) : (
                filteredAndSortedTransactions.map((tx) => {
                  const isChecked = Boolean(selectedTxIds[tx.id]);
                  const isCashLike =
                    tx.type === "deposit" || tx.type === "withdrawal" || tx.type === "interest";
                  return (
                    <tr
                      key={tx.id}
                      className={`transition-colors hover:bg-hover/60 ${
                        isChecked ? "bg-control-active/40" : ""
                      }`}
                    >
                      <td className="px-3 py-2 text-center">
                        <input
                          type="checkbox"
                          aria-label={`Velg transaksjon ${tx.ticker} ${tx.date}`}
                          data-testid={`tx-select-${tx.id}`}
                          checked={isChecked}
                          onChange={(e) =>
                            setSelectedTxIds((prev) => ({
                              ...prev,
                              [tx.id]: e.target.checked,
                            }))
                          }
                          className="rounded accent-accent cursor-pointer"
                        />
                      </td>
                      <td className="px-3 py-2 text-secondary whitespace-nowrap">
                        {formatShortDate(tx.date)}
                      </td>
                      <td className="px-3 py-2 text-primary whitespace-nowrap">
                        {accountNameById.get(tx.account_id) ?? tx.account_id}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <Badge variant={getTransactionTypeVariant(tx.type)}>
                          {getTransactionTypeLabel(tx.type)}
                        </Badge>
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        {tx.ticker === "CASH" ? (
                          <span className="text-muted font-medium">CASH</span>
                        ) : (
                          <Link
                            href={`/companies/${encodeURIComponent(tx.ticker)}`}
                            className="font-semibold text-primary hover:text-accent-text transition-colors"
                          >
                            {tx.ticker}
                          </Link>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        {isCashLike ? (
                          <span className="text-muted">–</span>
                        ) : (
                          <PrivacyValue>
                            {formatNumber(tx.shares, tx.shares % 1 === 0 ? 0 : 4)}
                          </PrivacyValue>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        {isCashLike ? (
                          <PrivacyValue>{formatCurrency(tx.price, tx.currency, 0)}</PrivacyValue>
                        ) : (
                          <span>{formatCurrency(tx.price, tx.currency, 2)}</span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right font-medium text-primary whitespace-nowrap">
                        <PrivacyValue>
                          {formatNOK(tx.shares * tx.price * tx.fx_rate, 0)}
                        </PrivacyValue>
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        {tx.fee > 0 ? (
                          <PrivacyValue className="text-secondary">
                            {formatNOK(tx.fee, 0)}
                          </PrivacyValue>
                        ) : (
                          <span className="text-muted">–</span>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        <span
                          className="block truncate max-w-[260px] text-[12px] text-secondary"
                          title={tx.note || undefined}
                        >
                          {tx.note || <span className="text-muted">–</span>}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right">
                        <button
                          type="button"
                          title="Slett transaksjon"
                          aria-label={`Slett transaksjon ${tx.ticker} ${tx.date}`}
                          data-testid={`delete-tx-${tx.id}`}
                          onClick={() => {
                            setDeleteTxError(null);
                            setDeleteTxTargets([tx]);
                          }}
                          className="p-1 rounded-[5px] text-muted hover:text-negative hover:bg-negative-soft transition-colors cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" strokeWidth={1.7} />
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Modals */}
      <TradeModal
        open={isTradeOpen}
        onClose={() => setIsTradeOpen(false)}
        accounts={portfolio.accounts}
        companies={companies}
        fxRates={portfolio.fxRates.rates}
      />

      <NordnetImportModal
        open={isImportOpen}
        onClose={() => setIsImportOpen(false)}
        accounts={portfolio.accounts}
      />

      <Modal
        open={createAccountCategory !== null}
        onClose={() => setCreateAccountCategory(null)}
        title={
          createAccountCategory === "savings"
            ? "Legg til BSU / Høyrentekonto"
            : "Ny investeringskonto"
        }
        subtitle="Lagres direkte i accounts.yaml (og oppretter åpningsbalanse for sparekonto ved startsaldo > 0)"
        size="md"
      >
        {createAccountCategory && (
          <CreateAccountForm
            defaultCategory={createAccountCategory}
            onClose={() => setCreateAccountCategory(null)}
          />
        )}
      </Modal>

      <Modal
        open={deleteAccountTarget !== null}
        onClose={() => {
          setDeleteAccountTarget(null);
          setDeleteAccountNeedsForce(false);
          setDeleteAccountConflictMsg(null);
        }}
        title={deleteAccountTarget ? `Slett konto — ${deleteAccountTarget.name}` : ""}
        subtitle="Fjerner kontoen fra accounts.yaml"
        size="sm"
      >
        {deleteAccountTarget && (
          <div className="space-y-4">
            <p className="text-[12.5px] text-secondary leading-relaxed">
              Er du sikker på at du vil slette{" "}
              <strong className="text-primary">{deleteAccountTarget.name}</strong> (
              {deleteAccountTarget.provider} · {deleteAccountTarget.type})?
            </p>

            {deleteAccountConflictMsg && (
              <div className="px-3 py-2.5 rounded-[6px] bg-warning-soft border border-warning/35 text-[12px] text-warning space-y-1">
                <div className="font-medium flex items-center gap-1.5">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  <span>Kontoen har registrerte transaksjoner</span>
                </div>
                <p>{deleteAccountConflictMsg}</p>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-divider">
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setDeleteAccountTarget(null);
                  setDeleteAccountNeedsForce(false);
                  setDeleteAccountConflictMsg(null);
                }}
              >
                Avbryt
              </Button>
              {deleteAccountNeedsForce ? (
                <Button
                  type="button"
                  variant="danger"
                  data-testid="confirm-force-delete-account-btn"
                  loading={deletingAccount}
                  onClick={() => void handleDeleteAccount(true)}
                >
                  Slett konto og transaksjoner
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="danger"
                  data-testid="confirm-delete-account-btn"
                  loading={deletingAccount}
                  onClick={() => void handleDeleteAccount(false)}
                >
                  Slett konto
                </Button>
              )}
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={deleteTxTargets !== null && deleteTxTargets.length > 0}
        onClose={() => setDeleteTxTargets(null)}
        title={
          deleteTxTargets && deleteTxTargets.length > 1
            ? `Slett ${deleteTxTargets.length} transaksjoner?`
            : "Slett transaksjon?"
        }
        subtitle="Fjerner valgte rader permanent fra transactions.csv og rekalkulerer sparekontosaldo"
        size="sm"
      >
        {deleteTxTargets && deleteTxTargets.length > 0 && (
          <div className="space-y-4">
            {deleteTxTargets.length === 1 ? (
              <div className="rounded-[6px] bg-canvas border border-hairline px-3 py-2 text-[12px] tabular-nums-lining space-y-1">
                <div className="font-semibold text-primary">
                  {getTransactionTypeLabel(deleteTxTargets[0].type)} · {deleteTxTargets[0].ticker}
                </div>
                <div className="text-secondary">
                  {formatShortDate(deleteTxTargets[0].date)} ·{" "}
                  {accountNameById.get(deleteTxTargets[0].account_id) ??
                    deleteTxTargets[0].account_id}{" "}
                  ·{" "}
                  {formatNOK(
                    deleteTxTargets[0].shares *
                      deleteTxTargets[0].price *
                      deleteTxTargets[0].fx_rate,
                    0
                  )}
                </div>
              </div>
            ) : (
              <p className="text-[12.5px] text-secondary leading-relaxed">
                Du er i ferd med å slette{" "}
                <strong className="text-primary">{deleteTxTargets.length} transaksjoner</strong>{" "}
                fra <span className="font-mono text-[11.5px]">transactions.csv</span>. Eventuelle
                berørte sparekontoer blir automatisk rekalkulert.
              </p>
            )}

            {deleteTxError && (
              <div className="px-3 py-2 rounded-[6px] bg-negative-soft border border-negative/30 text-[12px] text-negative">
                {deleteTxError}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-divider">
              <Button type="button" variant="secondary" onClick={() => setDeleteTxTargets(null)}>
                Avbryt
              </Button>
              <Button
                type="button"
                variant="danger"
                data-testid="confirm-delete-txs-btn"
                loading={deletingTxs}
                onClick={handleConfirmDeleteTransactions}
              >
                Slett permanent
              </Button>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={savingsModal !== null}
        onClose={() => setSavingsModal(null)}
        title={
          savingsModal
            ? savingsModal.mode === "transaction"
              ? `Innskudd / Uttak — ${savingsModal.account.name}`
              : savingsModal.mode === "rate_change"
                ? `Endre rente — ${savingsModal.account.name}`
                : `Avstem rente — ${savingsModal.account.name}`
            : ""
        }
        subtitle={
          savingsModal?.mode === "rate_change"
            ? "Legger til ny rad i rate_history med eksakt ikrafttredelsesdato"
            : savingsModal?.mode === "reconcile_interest"
              ? "Sammenlign beregnet påløpt rente mot bankens faktiske utbetaling"
              : "Lagres atomisk i transactions.csv og oppdaterer kontosaldo"
        }
        size="md"
      >
        {savingsModal && (
          <SavingsEventForm
            account={savingsModal.account}
            mode={savingsModal.mode}
            onClose={() => setSavingsModal(null)}
          />
        )}
      </Modal>
    </PageContainer>
  );
}
