"use client";

import React, { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, Search, Trash2 } from "lucide-react";
import { PageContainer } from "@/components/shell";
import {
  Badge,
  Button,
  Card,
  DataTable,
  EmptyState,
  Modal,
  TabPills,
  TableSkeleton,
  formatCurrency,
  formatPercent,
  type DataTableColumn,
} from "@/components/ui";
import {
  cagrToneClass,
  daysUntilIso,
  formatCountdownLabel,
  formatShortDate,
  getThesisImpactVariant,
  getTriggerMeta,
  signedToneClass,
} from "@/components/shared";
import { useAppState } from "@/contexts/AppStateContext";
import { useToast } from "@/contexts/ToastContext";
import type { CompanyOverviewItem, DataSourceBadge } from "@/lib/types";

interface CompaniesApiResponse {
  dataSource: DataSourceBadge;
  companies: CompanyOverviewItem[];
}

type StatusFilter = "all" | "portfolio" | "watchlist";
type AssetFilter = "all" | "equity" | "index_fund";

export function CompaniesPage() {
  const router = useRouter();
  const { dataVersion, bumpDataVersion, openAddCompany } = useAppState();
  const toast = useToast();

  const [companies, setCompanies] = useState<CompanyOverviewItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [assetFilter, setAssetFilter] = useState<AssetFilter>("all");
  const [sectorFilter, setSectorFilter] = useState<string>("all");
  const [search, setSearch] = useState<string>("");

  // Delete modal state
  const [deleteTarget, setDeleteTarget] = useState<CompanyOverviewItem | null>(null);
  const [deleteTransactions, setDeleteTransactions] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/companies", { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error ?? "Kunne ikke laste selskapslisten.");
        }
        return res.json() as Promise<CompaniesApiResponse>;
      })
      .then((payload) => {
        setCompanies(payload.companies);
        setError(null);
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError(err instanceof Error ? err.message : "Nettverksfeil ved lasting av selskaper.");
      });

    return () => controller.abort();
  }, [dataVersion]);

  const counts = useMemo(() => {
    const list = companies ?? [];
    const portfolio = list.filter((c) => c.company.status === "portfolio").length;
    const watchlist = list.filter((c) => c.company.status === "watchlist").length;
    const equities = list.filter((c) => (c.company.asset_type ?? "equity") === "equity").length;
    const funds = list.filter((c) => c.company.asset_type === "index_fund").length;
    return { all: list.length, portfolio, watchlist, equities, funds };
  }, [companies]);

  const sectors = useMemo(() => {
    const set = new Set<string>();
    for (const item of companies ?? []) {
      if (item.company.sector) set.add(item.company.sector);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, "nb"));
  }, [companies]);

  const filtered = useMemo(() => {
    const list = companies ?? [];
    const q = search.trim().toLowerCase();

    return list.filter((item) => {
      if (statusFilter !== "all" && item.company.status !== statusFilter) return false;
      const itemAsset = item.company.asset_type ?? "equity";
      if (assetFilter !== "all" && itemAsset !== assetFilter) return false;
      if (sectorFilter !== "all" && item.company.sector !== sectorFilter) return false;
      if (!q) return true;
      return (
        item.company.ticker.toLowerCase().includes(q) ||
        item.company.name.toLowerCase().includes(q) ||
        item.company.sector.toLowerCase().includes(q) ||
        item.company.country.toLowerCase().includes(q)
      );
    });
  }, [companies, statusFilter, assetFilter, sectorFilter, search]);

  const handleDeleteConfirm = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      const res = await fetch(
        `/api/companies/${encodeURIComponent(
          deleteTarget.company.ticker
        )}?deleteTransactions=${deleteTransactions ? "true" : "false"}`,
        { method: "DELETE" }
      );
      const body = (await res.json().catch(() => ({}))) as {
        deletedTransactionsCount?: number;
        error?: string;
      };
      if (!res.ok) {
        setDeleteError(body.error ?? "Kunne ikke slette selskap.");
        return;
      }

      toast.success(
        "Selskap slettet",
        `${deleteTarget.company.ticker} er fjernet${
          body.deletedTransactionsCount
            ? ` (${body.deletedTransactionsCount} transaksjoner slettet)`
            : ""
        }.`
      );
      setDeleteTarget(null);
      bumpDataVersion();
    } catch {
      setDeleteError("Nettverksfeil ved sletting.");
    } finally {
      setDeleting(false);
    }
  };

  const columns: DataTableColumn<CompanyOverviewItem>[] = useMemo(
    () => [
      {
        key: "ticker",
        header: "Selskap",
        sortable: true,
        sortValue: (c) => c.company.ticker,
        render: (c) => (
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="font-semibold text-primary">{c.company.ticker}</span>
              {c.company.asset_type === "index_fund" && <Badge variant="neutral">Fond</Badge>}
              <span className="text-[11px] text-muted">
                {c.company.status === "portfolio" ? "Portefølje" : "Watchlist"}
              </span>
            </div>
            <div className="text-[11.5px] text-secondary truncate max-w-[200px]">
              {c.company.name}
            </div>
          </div>
        ),
      },
      {
        key: "price",
        header: "Kurs / Dag",
        align: "right",
        sortable: true,
        sortValue: (c) => c.quote.price,
        render: (c) => (
          <div>
            <div className="font-medium text-primary">
              {c.quote.price !== null
                ? formatCurrency(c.quote.price, c.company.currency, 2)
                : "–"}
            </div>
            <div className={`text-[11px] ${signedToneClass(c.quote.dailyChangePct)}`}>
              {c.quote.dailyChangePct !== null
                ? formatPercent(c.quote.dailyChangePct, 1, true)
                : "–"}
            </div>
          </div>
        ),
      },
      {
        key: "weight",
        header: "Vekt",
        align: "right",
        sortable: true,
        sortValue: (c) => c.holding?.weightPct ?? 0,
        render: (c) =>
          c.holding && c.holding.weightPct > 0 ? (
            <span className="font-medium text-primary">
              {formatPercent(c.holding.weightPct, 1)}
            </span>
          ) : (
            <span className="text-muted">–</span>
          ),
      },
      {
        key: "sector",
        header: "Sektor / Land",
        sortable: true,
        sortValue: (c) => c.company.sector,
        render: (c) => (
          <div>
            <div className="text-primary">{c.company.sector || "Annet"}</div>
            <div className="text-[11px] text-muted">{c.company.country || "–"}</div>
          </div>
        ),
      },
      {
        key: "weightedCagr",
        header: "Vektet CAGR",
        align: "right",
        sortable: true,
        sortValue: (c) =>
          c.valuation.isEvaluated && c.company.asset_type !== "index_fund"
            ? c.valuation.weightedCagrPct
            : null,
        render: (c) =>
          c.valuation.isEvaluated &&
          c.company.asset_type !== "index_fund" &&
          c.valuation.weightedCagrPct !== null ? (
            <span className={`font-semibold ${cagrToneClass(c.valuation.weightedCagrPct)}`}>
              {formatPercent(c.valuation.weightedCagrPct, 1, true)}
            </span>
          ) : (
            <span className="text-muted">–</span>
          ),
      },
      {
        key: "marginOfSafety",
        header: "Sikkerhetsm.",
        align: "right",
        sortable: true,
        sortValue: (c) =>
          c.valuation.isEvaluated && c.company.asset_type !== "index_fund"
            ? c.valuation.marginOfSafetyPct
            : null,
        render: (c) =>
          c.valuation.isEvaluated &&
          c.company.asset_type !== "index_fund" &&
          c.valuation.marginOfSafetyPct !== null ? (
            <span className={signedToneClass(c.valuation.marginOfSafetyPct)}>
              {formatPercent(c.valuation.marginOfSafetyPct, 1)}
            </span>
          ) : (
            <span className="text-muted">–</span>
          ),
      },
      {
        key: "trigger",
        header: "Trigger",
        align: "center",
        sortable: true,
        sortValue: (c) =>
          !c.valuation.isEvaluated || c.company.asset_type === "index_fund"
            ? -1
            : c.valuation.triggerStatus === "buy_zone"
              ? 2
              : c.valuation.triggerStatus === "sell_zone"
                ? 1
                : 0,
        render: (c) => {
          if (c.company.asset_type === "index_fund" || !c.valuation.isEvaluated) {
            return <span className="text-muted">–</span>;
          }
          const meta = getTriggerMeta(c.valuation.triggerStatus);
          return <Badge variant={meta.variant}>{meta.label}</Badge>;
        },
      },
      {
        key: "nextEarnings",
        header: "Neste rapport",
        align: "right",
        sortable: true,
        sortValue: (c) => c.company.next_earnings_date ?? "9999-99-99",
        render: (c) => {
          if (c.company.asset_type === "index_fund" || !c.company.next_earnings_date) {
            return <span className="text-muted">–</span>;
          }
          const days = daysUntilIso(c.company.next_earnings_date);
          return (
            <div>
              <div className="text-primary">{formatShortDate(c.company.next_earnings_date)}</div>
              {days !== null && (
                <div className="text-[11px] text-muted">{formatCountdownLabel(days)}</div>
              )}
            </div>
          );
        },
      },
      {
        key: "thesisCheck",
        header: "Tese-sjekk",
        align: "center",
        sortable: true,
        sortValue: (c) => c.quarters.latest?.thesis_impact ?? "",
        render: (c) => {
          if (c.company.asset_type === "index_fund") {
            return <span className="text-muted">–</span>;
          }
          const latest = c.quarters.latest;
          if (!latest) return <span className="text-muted">–</span>;
          return (
            <div className="inline-flex items-center gap-1.5">
              <Badge variant={getThesisImpactVariant(latest.thesis_impact)}>
                {latest.thesis_impact}
              </Badge>
              <span className="text-[11px] text-muted">{latest.period}</span>
            </div>
          );
        },
      },
      {
        key: "actions",
        header: "",
        align: "right",
        width: "40px",
        render: (c) => (
          <button
            type="button"
            title={`Slett ${c.company.ticker}`}
            aria-label={`Slett ${c.company.ticker}`}
            data-testid={`delete-company-row-${c.company.ticker}`}
            onClick={(e) => {
              e.stopPropagation();
              setDeleteTransactions(false);
              setDeleteError(null);
              setDeleteTarget(c);
            }}
            className="p-1.5 rounded-[5px] text-muted hover:text-negative hover:bg-negative-soft transition-colors cursor-pointer"
          >
            <Trash2 className="h-3.5 w-3.5" strokeWidth={1.7} />
          </button>
        ),
      },
    ],
    []
  );

  return (
    <PageContainer>
      {/* Filter & search controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <TabPills
            activeId={statusFilter}
            onChange={(id) => setStatusFilter(id as StatusFilter)}
            items={[
              { id: "all", label: "Alle", count: counts.all },
              { id: "portfolio", label: "Portefølje", count: counts.portfolio },
              { id: "watchlist", label: "Watchlist", count: counts.watchlist },
            ]}
          />

          <TabPills
            size="sm"
            activeId={assetFilter}
            onChange={(id) => setAssetFilter(id as AssetFilter)}
            items={[
              { id: "all", label: "Alle typer" },
              { id: "equity", label: "Aksjer", count: counts.equities },
              { id: "index_fund", label: "Indeksfond", count: counts.funds },
            ]}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search
              className="h-3.5 w-3.5 text-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
              strokeWidth={1.7}
            />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filtrer ticker, navn, sektor..."
              aria-label="Søk i selskaper"
              className="h-8 w-[210px] sm:w-[240px] pl-8 pr-2.5 rounded-[6px] bg-surface border border-hairline text-[12.5px] text-primary placeholder:text-muted focus:outline-none focus:border-accent"
            />
          </div>

          <select
            value={sectorFilter}
            onChange={(e) => setSectorFilter(e.target.value)}
            aria-label="Filtrer på sektor"
            className="h-8 px-2.5 rounded-[6px] bg-surface border border-hairline text-[12.5px] text-primary focus:outline-none focus:border-accent"
          >
            <option value="all">Alle sektorer</option>
            {sectors.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>
      </div>

      {error && !companies ? (
        <Card>
          <EmptyState title="Kunne ikke laste selskaper" description={error} />
        </Card>
      ) : !companies ? (
        <TableSkeleton rows={6} cols={8} />
      ) : companies.length === 0 ? (
        <Card>
          <EmptyState
            title="Ingen selskaper i universet ennå"
            description="Legg til ditt første selskap eller indeksfond for å komme i gang."
            action={
              <Button
                variant="primary"
                leftIcon={<Plus className="h-3.5 w-3.5" />}
                onClick={openAddCompany}
              >
                Legg til selskap
              </Button>
            }
          />
        </Card>
      ) : (
        <Card noPadding>
          <DataTable
            data={filtered}
            columns={columns}
            rowKey={(c) => c.company.ticker}
            defaultSortKey="weight"
            defaultSortDirection="desc"
            onRowClick={(c) =>
              router.push(`/companies/${encodeURIComponent(c.company.ticker)}`)
            }
            emptyMessage="Ingen selskaper matcher søket eller filteret."
          />
        </Card>
      )}

      {/* Delete Company Confirmation Modal */}
      <Modal
        open={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        title={
          deleteTarget
            ? `Slett ${deleteTarget.company.name} (${deleteTarget.company.ticker})?`
            : ""
        }
        subtitle="Fjerner hele selskapsmappen permanent fra porteføljedataene"
        size="sm"
      >
        {deleteTarget && (
          <div className="space-y-4">
            <p className="text-[12.5px] text-secondary leading-relaxed">
              Mappen{" "}
              <code className="font-mono text-[11.5px] text-primary">
                companies/{deleteTarget.company.ticker}/
              </code>{" "}
              slettes permanent.
            </p>

            <label className="flex items-start gap-2.5 p-2.5 rounded-[6px] bg-canvas border border-hairline text-[12.5px] text-primary cursor-pointer select-none">
              <input
                type="checkbox"
                checked={deleteTransactions}
                onChange={(e) => setDeleteTransactions(e.target.checked)}
                className="mt-0.5 rounded accent-accent"
              />
              <span>
                Slett også tilhørende transaksjoner fra{" "}
                <span className="font-mono text-[11.5px]">transactions.csv</span>
              </span>
            </label>

            {deleteError && (
              <div className="px-3 py-2 rounded-[6px] bg-negative-soft border border-negative/30 text-[12px] text-negative">
                {deleteError}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-divider">
              <Button type="button" variant="secondary" onClick={() => setDeleteTarget(null)}>
                Avbryt
              </Button>
              <Button
                type="button"
                variant="danger"
                loading={deleting}
                onClick={handleDeleteConfirm}
              >
                Slett permanent
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </PageContainer>
  );
}
