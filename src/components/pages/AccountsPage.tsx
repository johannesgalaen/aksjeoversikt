"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Plus, Search, Upload } from "lucide-react";
import { PageContainer } from "@/components/shell";
import {
  Badge,
  Button,
  Card,
  CardSkeleton,
  DataTable,
  EmptyState,
  PrivacyValue,
  TableSkeleton,
  formatCurrency,
  formatNOK,
  formatNumber,
  formatPercent,
  type DataTableColumn,
} from "@/components/ui";
import {
  NordnetImportModal,
  TradeModal,
  formatShortDate,
  getTransactionTypeLabel,
  getTransactionTypeVariant,
  type TradeCompanyOption,
} from "@/components/shared";
import { useAppState } from "@/contexts/AppStateContext";
import type {
  Account,
  CompanyOverviewItem,
  DataSourceBadge,
  PortfolioResponse,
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

export function AccountsPage() {
  const { dataVersion } = useAppState();

  const [portfolio, setPortfolio] = useState<PortfolioResponse | null>(null);
  const [txData, setTxData] = useState<TransactionsApiResponse | null>(null);
  const [companies, setCompanies] = useState<TradeCompanyOption[]>([]);
  const [error, setError] = useState<string | null>(null);

  const [isTradeOpen, setIsTradeOpen] = useState(false);
  const [isImportOpen, setIsImportOpen] = useState(false);

  const [accountFilter, setAccountFilter] = useState<string>("all");
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [tickerSearch, setTickerSearch] = useState<string>("");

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

  const filteredTransactions = useMemo(() => {
    const list = txData?.transactions ?? [];
    const q = tickerSearch.trim().toLowerCase();

    return list.filter((tx) => {
      if (accountFilter !== "all" && tx.account_id !== accountFilter) return false;
      if (typeFilter !== "all" && tx.type !== typeFilter) return false;
      if (!q) return true;
      return (
        tx.ticker.toLowerCase().includes(q) ||
        tx.note.toLowerCase().includes(q) ||
        (accountNameById.get(tx.account_id) ?? tx.account_id).toLowerCase().includes(q)
      );
    });
  }, [txData, accountFilter, typeFilter, tickerSearch, accountNameById]);

  const columns: DataTableColumn<Transaction>[] = useMemo(
    () => [
      {
        key: "date",
        header: "Dato",
        sortable: true,
        sortValue: (tx) => tx.date,
        render: (tx) => <span className="text-secondary">{formatShortDate(tx.date)}</span>,
      },
      {
        key: "account",
        header: "Konto",
        sortable: true,
        sortValue: (tx) => accountNameById.get(tx.account_id) ?? tx.account_id,
        render: (tx) => (
          <span className="text-primary">{accountNameById.get(tx.account_id) ?? tx.account_id}</span>
        ),
      },
      {
        key: "type",
        header: "Type",
        sortable: true,
        sortValue: (tx) => tx.type,
        render: (tx) => (
          <Badge variant={getTransactionTypeVariant(tx.type)}>
            {getTransactionTypeLabel(tx.type)}
          </Badge>
        ),
      },
      {
        key: "ticker",
        header: "Ticker",
        sortable: true,
        sortValue: (tx) => tx.ticker,
        render: (tx) =>
          tx.ticker === "CASH" ? (
            <span className="text-muted font-medium">CASH</span>
          ) : (
            <Link
              href={`/companies/${encodeURIComponent(tx.ticker)}`}
              className="font-semibold text-primary hover:text-accent-text transition-colors"
            >
              {tx.ticker}
            </Link>
          ),
      },
      {
        key: "shares",
        header: "Antall",
        align: "right",
        sortable: true,
        sortValue: (tx) => tx.shares,
        render: (tx) =>
          tx.type === "deposit" || tx.type === "withdrawal" ? (
            <span className="text-muted">–</span>
          ) : (
            <PrivacyValue>
              {formatNumber(tx.shares, tx.shares % 1 === 0 ? 0 : 2)}
            </PrivacyValue>
          ),
      },
      {
        key: "price",
        header: "Kurs / Enhet",
        align: "right",
        sortable: true,
        sortValue: (tx) => tx.price,
        render: (tx) =>
          tx.type === "deposit" || tx.type === "withdrawal" ? (
            <PrivacyValue>{formatCurrency(tx.price, tx.currency, 0)}</PrivacyValue>
          ) : (
            <span>{formatCurrency(tx.price, tx.currency, 2)}</span>
          ),
      },
      {
        key: "totalNok",
        header: "Beløp (NOK)",
        align: "right",
        sortable: true,
        sortValue: (tx) => tx.shares * tx.price * tx.fx_rate,
        render: (tx) => (
          <PrivacyValue className="font-medium text-primary">
            {formatNOK(tx.shares * tx.price * tx.fx_rate, 0)}
          </PrivacyValue>
        ),
      },
      {
        key: "fee",
        header: "Kurtasje",
        align: "right",
        sortable: true,
        sortValue: (tx) => tx.fee,
        render: (tx) =>
          tx.fee > 0 ? (
            <PrivacyValue className="text-secondary">{formatNOK(tx.fee, 0)}</PrivacyValue>
          ) : (
            <span className="text-muted">–</span>
          ),
      },
      {
        key: "note",
        header: "Begrunnelse / Notat",
        render: (tx) => (
          <span
            className="block truncate max-w-[300px] text-[12px] text-secondary"
            title={tx.note || undefined}
          >
            {tx.note || <span className="text-muted">–</span>}
          </span>
        ),
      },
    ],
    [accountNameById]
  );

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

  return (
    <PageContainer>
      {/* Top Action Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-[12.5px] text-secondary tabular-nums-lining">
          Investering:{" "}
          <PrivacyValue className="font-semibold text-primary">
            {formatNOK(portfolio.summary.totalInvestmentValueNok, 0)}
          </PrivacyValue>
          <span className="mx-2 text-muted">·</span>
          Sparing &amp; kontanter:{" "}
          <PrivacyValue className="font-semibold text-primary">
            {formatNOK(portfolio.summary.savingsCashNok, 0)}
          </PrivacyValue>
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
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="text-[13.5px] font-semibold text-primary tracking-[-0.01em]">
            Investeringskontoer
          </h2>
          <span className="text-[11.5px] text-muted">
            Inngår i aksjevekter og porteføljeavkastning
          </span>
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
              action={<Badge variant="neutral">{acc.holdingsCount} aksjer</Badge>}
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
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-[13.5px] font-semibold text-primary tracking-[-0.01em]">
            Sparing &amp; kontanter (BSU &amp; Høyrentekonto)
          </h2>
          <span className="text-[11.5px] text-muted">
            Holdes alltid utenfor aksjevekter og aksjeavkastning
          </span>
        </div>

        {savingsAccounts.length === 0 ? (
          <Card>
            <div className="text-[12.5px] text-secondary">
              Ingen sparekontoer konfigurert i <span className="font-mono text-[11.5px]">accounts.yaml</span>.
            </div>
          </Card>
        ) : (
          <div
            className={`grid grid-cols-1 md:grid-cols-2 ${
              savingsAccounts.length >= 3 ? "xl:grid-cols-3" : ""
            } gap-4`}
          >
            {savingsAccounts.map((acc) => (
              <Card
                key={acc.id}
                title={acc.name}
                subtitle={`${acc.provider} · ${acc.type}`}
                action={
                  typeof acc.interest_rate_pct === "number" ? (
                    <Badge variant="positive">
                      {formatPercent(acc.interest_rate_pct, 2)} rente
                    </Badge>
                  ) : undefined
                }
              >
                <div className="space-y-2.5">
                  <div className="text-[20px] font-semibold text-primary tabular-nums-lining tracking-[-0.02em]">
                    <PrivacyValue>{formatNOK(acc.cashNok, 0)}</PrivacyValue>
                  </div>
                  <dl className="divide-y divide-divider text-[12.5px] tabular-nums-lining">
                    <div className="flex items-center justify-between py-1">
                      <dt className="text-secondary">Kategori</dt>
                      <dd className="text-secondary">Sparing &amp; kontanter</dd>
                    </div>
                    {typeof acc.interest_rate_pct === "number" && (
                      <div className="flex items-center justify-between py-1">
                        <dt className="text-secondary">Estimert årsrente</dt>
                        <dd className="font-medium text-accent-text">
                          <PrivacyValue>
                            {formatNOK((acc.cashNok * acc.interest_rate_pct) / 100, 0)}
                          </PrivacyValue>
                        </dd>
                      </div>
                    )}
                  </dl>
                </div>
              </Card>
            ))}
          </div>
        )}
      </section>

      {/* Section 3: Transaksjonshistorikk */}
      <Card
        title="Transaksjoner"
        subtitle={`${filteredTransactions.length} av ${txData.transactions.length} transaksjoner fra transactions.csv`}
        action={
          <div className="flex flex-wrap items-center gap-2">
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
        <DataTable
          data={filteredTransactions}
          columns={columns}
          rowKey={(tx) => tx.id}
          defaultSortKey="date"
          defaultSortDirection="desc"
          emptyMessage="Ingen transaksjoner matcher filteret."
        />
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
    </PageContainer>
  );
}
