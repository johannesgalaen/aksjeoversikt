"use client";

import React, { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, Search } from "lucide-react";
import { PageContainer } from "@/components/shell";
import {
  Badge,
  Button,
  Card,
  DataTable,
  EmptyState,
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
  getConvictionVariant,
  getThesisImpactVariant,
  getTriggerMeta,
  signedToneClass,
} from "@/components/shared";
import { useAppState } from "@/contexts/AppStateContext";
import type { CompanyOverviewItem, DataSourceBadge } from "@/lib/types";

interface CompaniesApiResponse {
  dataSource: DataSourceBadge;
  companies: CompanyOverviewItem[];
}

type StatusFilter = "all" | "portfolio" | "watchlist";

export function CompaniesPage() {
  const router = useRouter();
  const { dataVersion, openAddCompany } = useAppState();

  const [companies, setCompanies] = useState<CompanyOverviewItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [sectorFilter, setSectorFilter] = useState<string>("all");
  const [search, setSearch] = useState<string>("");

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
    return { all: list.length, portfolio, watchlist };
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
      if (sectorFilter !== "all" && item.company.sector !== sectorFilter) return false;
      if (!q) return true;
      return (
        item.company.ticker.toLowerCase().includes(q) ||
        item.company.name.toLowerCase().includes(q) ||
        item.company.sector.toLowerCase().includes(q) ||
        item.company.country.toLowerCase().includes(q)
      );
    });
  }, [companies, statusFilter, sectorFilter, search]);

  const columns: DataTableColumn<CompanyOverviewItem>[] = useMemo(
    () => [
      {
        key: "ticker",
        header: "Selskap",
        sortable: true,
        sortValue: (c) => c.company.ticker,
        render: (c) => (
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="font-semibold text-primary">{c.company.ticker}</span>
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
        sortValue: (c) => c.valuation.weightedCagrPct,
        render: (c) => (
          <span className={`font-semibold ${cagrToneClass(c.valuation.weightedCagrPct)}`}>
            {c.valuation.weightedCagrPct !== null
              ? formatPercent(c.valuation.weightedCagrPct, 1, true)
              : "–"}
          </span>
        ),
      },
      {
        key: "marginOfSafety",
        header: "Sikkerhetsm.",
        align: "right",
        sortable: true,
        sortValue: (c) => c.valuation.marginOfSafetyPct,
        render: (c) => (
          <span className={signedToneClass(c.valuation.marginOfSafetyPct)}>
            {c.valuation.marginOfSafetyPct !== null
              ? formatPercent(c.valuation.marginOfSafetyPct, 1)
              : "–"}
          </span>
        ),
      },
      {
        key: "trigger",
        header: "Trigger",
        align: "center",
        sortable: true,
        sortValue: (c) =>
          c.valuation.triggerStatus === "buy_zone"
            ? 2
            : c.valuation.triggerStatus === "sell_zone"
              ? 1
              : 0,
        render: (c) => {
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
        key: "conviction",
        header: "Conviction",
        align: "center",
        sortable: true,
        sortValue: (c) =>
          c.thesis.conviction === "Høy" ? 3 : c.thesis.conviction === "Middels" ? 2 : 1,
        render: (c) => (
          <Badge variant={getConvictionVariant(c.thesis.conviction)}>
            {c.thesis.conviction}
          </Badge>
        ),
      },
    ],
    []
  );

  return (
    <PageContainer>
      {/* Filter & search controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <TabPills
          activeId={statusFilter}
          onChange={(id) => setStatusFilter(id as StatusFilter)}
          items={[
            { id: "all", label: "Alle", count: counts.all },
            { id: "portfolio", label: "Portefølje", count: counts.portfolio },
            { id: "watchlist", label: "Watchlist", count: counts.watchlist },
          ]}
        />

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
              className="h-8 w-[220px] sm:w-[260px] pl-8 pr-2.5 rounded-[6px] bg-surface border border-hairline text-[12.5px] text-primary placeholder:text-muted focus:outline-none focus:border-accent"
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
            description="Legg til ditt første selskap for å opprette tese, verdsettelsesmodell og kvartalsoppfølging."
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
            defaultSortKey="weightedCagr"
            defaultSortDirection="desc"
            onRowClick={(c) =>
              router.push(`/companies/${encodeURIComponent(c.company.ticker)}`)
            }
            emptyMessage="Ingen selskaper matcher søket eller filteret."
          />
        </Card>
      )}
    </PageContainer>
  );
}
