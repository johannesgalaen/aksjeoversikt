"use client";

import React, { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Search } from "lucide-react";
import { PageContainer } from "@/components/shell";
import {
  Badge,
  Card,
  DataTable,
  EmptyState,
  Skeleton,
  TabPills,
  TableSkeleton,
  formatPercent,
  type DataTableColumn,
} from "@/components/ui";
import {
  cagrToneClass,
  getConvictionVariant,
  getModelShortLabel,
  getTriggerMeta,
  signedToneClass,
} from "@/components/shared";
import { useAppState } from "@/contexts/AppStateContext";
import type { CompanyOverviewItem, DataSourceBadge } from "@/lib/types";

interface CompaniesApiResponse {
  dataSource: DataSourceBadge;
  companies: CompanyOverviewItem[];
}

interface RankedValuationRow extends CompanyOverviewItem {
  rank: number;
}

type ValuationFilter = "all" | "portfolio" | "watchlist" | "buy_zone";

export function ValuationUniversePage() {
  const router = useRouter();
  const { dataVersion } = useAppState();

  const [companies, setCompanies] = useState<CompanyOverviewItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<ValuationFilter>("all");
  const [search, setSearch] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/companies", { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error ?? "Kunne ikke laste valuation-universet.");
        }
        return res.json() as Promise<CompaniesApiResponse>;
      })
      .then((payload) => {
        setCompanies(payload.companies);
        setError(null);
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError(err instanceof Error ? err.message : "Nettverksfeil ved lasting av valuation.");
      });

    return () => controller.abort();
  }, [dataVersion]);

  const rankedAll: RankedValuationRow[] = useMemo(() => {
    const sorted = [...(companies ?? [])].sort(
      (a, b) => (b.valuation.weightedCagrPct ?? -999) - (a.valuation.weightedCagrPct ?? -999)
    );
    return sorted.map((item, idx) => ({ ...item, rank: idx + 1 }));
  }, [companies]);

  const counts = useMemo(() => {
    const portfolio = rankedAll.filter((c) => c.company.status === "portfolio").length;
    const watchlist = rankedAll.filter((c) => c.company.status === "watchlist").length;
    const buyZone = rankedAll.filter((c) => c.valuation.triggerStatus === "buy_zone").length;
    const sellZone = rankedAll.filter((c) => c.valuation.triggerStatus === "sell_zone").length;
    return { all: rankedAll.length, portfolio, watchlist, buyZone, sellZone };
  }, [rankedAll]);

  const topCandidate = rankedAll[0] ?? null;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rankedAll.filter((item) => {
      if (filter === "portfolio" && item.company.status !== "portfolio") return false;
      if (filter === "watchlist" && item.company.status !== "watchlist") return false;
      if (filter === "buy_zone" && item.valuation.triggerStatus !== "buy_zone") return false;
      if (!q) return true;
      return (
        item.company.ticker.toLowerCase().includes(q) ||
        item.company.name.toLowerCase().includes(q) ||
        item.company.sector.toLowerCase().includes(q)
      );
    });
  }, [rankedAll, filter, search]);

  const columns: DataTableColumn<RankedValuationRow>[] = useMemo(
    () => [
      {
        key: "rank",
        header: "Rang",
        align: "center",
        sortable: true,
        sortValue: (r) => r.rank,
        width: "56px",
        render: (r) => <span className="text-muted font-medium">#{r.rank}</span>,
      },
      {
        key: "ticker",
        header: "Selskap",
        sortable: true,
        sortValue: (r) => r.company.ticker,
        render: (r) => (
          <div className="min-w-0">
            <div className="font-semibold text-primary leading-tight">{r.company.ticker}</div>
            <div className="text-[11.5px] text-secondary truncate max-w-[180px] leading-tight mt-0.5">
              {r.company.name}
            </div>
          </div>
        ),
      },
      {
        key: "status",
        header: "Status",
        sortable: true,
        sortValue: (r) => r.company.status,
        render: (r) => (
          <span className="text-secondary text-[12px]">
            {r.company.status === "portfolio" ? "Portefølje" : "Watchlist"}
          </span>
        ),
      },
      {
        key: "activeModel",
        header: "Aktiv modell",
        sortable: true,
        sortValue: (r) => r.valuation.activeModel,
        render: (r) => (
          <span className="text-secondary">{getModelShortLabel(r.valuation.activeModel)}</span>
        ),
      },
      {
        key: "bear",
        header: "Bear",
        align: "right",
        sortable: true,
        sortValue: (r) => r.valuation.bearCagrPct,
        render: (r) => (
          <span className={signedToneClass(r.valuation.bearCagrPct)}>
            {r.valuation.bearCagrPct !== null
              ? formatPercent(r.valuation.bearCagrPct, 1, true)
              : "–"}
          </span>
        ),
      },
      {
        key: "base",
        header: "Base",
        align: "right",
        sortable: true,
        sortValue: (r) => r.valuation.baseCagrPct,
        render: (r) => (
          <span className="text-primary">
            {r.valuation.baseCagrPct !== null
              ? formatPercent(r.valuation.baseCagrPct, 1, true)
              : "–"}
          </span>
        ),
      },
      {
        key: "bull",
        header: "Bull",
        align: "right",
        sortable: true,
        sortValue: (r) => r.valuation.bullCagrPct,
        render: (r) => (
          <span className="text-accent-text">
            {r.valuation.bullCagrPct !== null
              ? formatPercent(r.valuation.bullCagrPct, 1, true)
              : "–"}
          </span>
        ),
      },
      {
        key: "weightedCagr",
        header: "Vektet CAGR",
        align: "right",
        sortable: true,
        sortValue: (r) => r.valuation.weightedCagrPct,
        render: (r) => (
          <span className={`font-semibold ${cagrToneClass(r.valuation.weightedCagrPct)}`}>
            {r.valuation.weightedCagrPct !== null
              ? formatPercent(r.valuation.weightedCagrPct, 1, true)
              : "–"}
          </span>
        ),
      },
      {
        key: "marginOfSafety",
        header: "Sikkerhetsm.",
        align: "right",
        sortable: true,
        sortValue: (r) => r.valuation.marginOfSafetyPct,
        render: (r) => (
          <span className={`font-medium ${signedToneClass(r.valuation.marginOfSafetyPct)}`}>
            {r.valuation.marginOfSafetyPct !== null
              ? formatPercent(r.valuation.marginOfSafetyPct, 1)
              : "–"}
          </span>
        ),
      },
      {
        key: "trigger",
        header: "Trigger",
        align: "center",
        sortable: true,
        sortValue: (r) =>
          r.valuation.triggerStatus === "buy_zone"
            ? 2
            : r.valuation.triggerStatus === "sell_zone"
              ? 1
              : 0,
        render: (r) => {
          const meta = getTriggerMeta(r.valuation.triggerStatus);
          return <Badge variant={meta.variant}>{meta.label}</Badge>;
        },
      },
      {
        key: "weight",
        header: "Vekt / Mål",
        align: "right",
        sortable: true,
        sortValue: (r) => r.holding?.weightPct ?? 0,
        render: (r) => (
          <span className="inline-flex items-baseline gap-1">
            <span className="text-primary font-medium">
              {formatPercent(r.holding?.weightPct ?? 0, 1)}
            </span>
            <span className="text-[11px] text-muted">
              / {formatPercent(r.thesis.targetWeightPct, 0)}
            </span>
          </span>
        ),
      },
      {
        key: "conviction",
        header: "Conviction",
        align: "center",
        sortable: true,
        sortValue: (r) =>
          r.thesis.conviction === "Høy" ? 3 : r.thesis.conviction === "Middels" ? 2 : 1,
        render: (r) => (
          <Badge variant={getConvictionVariant(r.thesis.conviction)}>
            {r.thesis.conviction}
          </Badge>
        ),
      },
    ],
    []
  );

  return (
    <PageContainer>
      {/* Summary Strip — strictly per-company metrics, never aggregated portfolio CAGR */}
      {!companies && !error ? (
        <div className="bg-surface border border-hairline rounded-[8px] p-4 grid grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="space-y-2">
              <Skeleton className="h-3 w-24" />
              <Skeleton className="h-6 w-20" />
            </div>
          ))}
        </div>
      ) : (
        <section className="bg-surface border border-hairline rounded-[8px] grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-divider">
          <div className="px-4 py-3">
            <div className="text-[11.5px] font-medium text-secondary">Selskaper i universet</div>
            <div className="text-[19px] font-semibold text-primary tabular-nums-lining mt-1">
              {counts.all}
            </div>
            <div className="text-[11.5px] text-muted mt-0.5">
              {counts.portfolio} portefølje · {counts.watchlist} watchlist
            </div>
          </div>
          <div className="px-4 py-3">
            <div className="text-[11.5px] font-medium text-secondary">I kjøpssone</div>
            <div className="text-[19px] font-semibold text-accent-text tabular-nums-lining mt-1">
              {counts.buyZone}
            </div>
            <div className="text-[11.5px] text-muted mt-0.5">Kurs ≤ Kjøp under-trigger</div>
          </div>
          <div className="px-4 py-3">
            <div className="text-[11.5px] font-medium text-secondary">I salgssone</div>
            <div
              className={`text-[19px] font-semibold tabular-nums-lining mt-1 ${
                counts.sellZone > 0 ? "text-negative" : "text-primary"
              }`}
            >
              {counts.sellZone}
            </div>
            <div className="text-[11.5px] text-muted mt-0.5">Kurs ≥ Selg over-trigger</div>
          </div>
          <div className="px-4 py-3">
            <div className="text-[11.5px] font-medium text-secondary">
              Topprangert enkeltaksje
            </div>
            <div className="flex items-baseline gap-2 mt-1 tabular-nums-lining">
              <span className="text-[19px] font-semibold text-accent-text">
                {topCandidate?.valuation.weightedCagrPct !== null &&
                topCandidate?.valuation.weightedCagrPct !== undefined
                  ? formatPercent(topCandidate.valuation.weightedCagrPct, 1, true)
                  : "–"}
              </span>
              {topCandidate && (
                <span className="text-[12.5px] font-medium text-primary">
                  {topCandidate.company.ticker}
                </span>
              )}
            </div>
            <div className="text-[11.5px] text-muted mt-0.5">
              Vektet CAGR beregnes kun per selskap
            </div>
          </div>
        </section>
      )}

      {/* Filter & search bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <TabPills
          activeId={filter}
          onChange={(id) => setFilter(id as ValuationFilter)}
          items={[
            { id: "all", label: "Alle", count: counts.all },
            { id: "portfolio", label: "Portefølje", count: counts.portfolio },
            { id: "watchlist", label: "Watchlist", count: counts.watchlist },
            { id: "buy_zone", label: "Kjøpssone", count: counts.buyZone },
          ]}
        />

        <div className="relative">
          <Search
            className="h-3.5 w-3.5 text-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
            strokeWidth={1.7}
          />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Søk i universet..."
            aria-label="Søk i valuation-univers"
            className="h-8 w-[220px] sm:w-[260px] pl-8 pr-2.5 rounded-[6px] bg-surface border border-hairline text-[12.5px] text-primary placeholder:text-muted focus:outline-none focus:border-accent"
          />
        </div>
      </div>

      {error && !companies ? (
        <Card>
          <EmptyState title="Kunne ikke laste valuation-univers" description={error} />
        </Card>
      ) : !companies ? (
        <TableSkeleton rows={6} cols={10} />
      ) : (
        <Card
          title="Rangert mulighetsunivers"
          subtitle="Sortert på sannsynlighetsvektet forventet avkastning (CAGR) per enkelt selskap · Klikk rad for å justere modell og slidere"
          noPadding
        >
          <DataTable
            data={filtered}
            columns={columns}
            rowKey={(r) => r.company.ticker}
            defaultSortKey="weightedCagr"
            defaultSortDirection="desc"
            onRowClick={(r) =>
              router.push(`/companies/${encodeURIComponent(r.company.ticker)}?tab=valuation`)
            }
            emptyMessage="Ingen selskaper matcher valgt filter."
          />
        </Card>
      )}
    </PageContainer>
  );
}
