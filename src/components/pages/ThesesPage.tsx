"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, BookOpen, Search } from "lucide-react";
import { PageContainer } from "@/components/shell";
import {
  Badge,
  Card,
  CardSkeleton,
  DataTable,
  EmptyState,
  TabPills,
  TableSkeleton,
  formatPercent,
  type DataTableColumn,
} from "@/components/ui";
import {
  InlineMarkdown,
  formatShortDate,
  getThesisImpactVariant,
  stripMarkdownSyntax,
} from "@/components/shared";
import { useAppState } from "@/contexts/AppStateContext";
import type {
  CompanyOverviewItem,
  DataSourceBadge,
  ThesesResponse,
  ThesisImpact,
  ThesisOverviewItem,
} from "@/lib/types";

interface CompaniesApiResponse {
  dataSource: DataSourceBadge;
  companies: CompanyOverviewItem[];
}

interface EnrichedThesisRow extends ThesisOverviewItem {
  latestImpact: ThesisImpact | null;
  latestQuarterPeriod: string | null;
}

type ThesisFilter = "all" | "portfolio" | "watchlist" | "stale";

export function ThesesPage() {
  const router = useRouter();
  const { dataVersion } = useAppState();

  const [thesesData, setThesesData] = useState<ThesesResponse | null>(null);
  const [companiesData, setCompaniesData] = useState<CompanyOverviewItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [filter, setFilter] = useState<ThesisFilter>("all");
  const [logTickerFilter, setLogTickerFilter] = useState<string>("all");
  const [logSearch, setLogSearch] = useState("");

  useEffect(() => {
    const controller = new AbortController();

    Promise.all([
      fetch("/api/theses", { signal: controller.signal }).then(async (res) => {
        if (!res.ok) throw new Error("Kunne ikke laste teser.");
        return res.json() as Promise<ThesesResponse>;
      }),
      fetch("/api/companies", { signal: controller.signal }).then(async (res) => {
        if (!res.ok) return { dataSource: { isDemo: true, source: "demo" as const, label: "" }, companies: [] };
        return res.json() as Promise<CompaniesApiResponse>;
      }),
    ])
      .then(([tData, cData]) => {
        setThesesData(tData);
        setCompaniesData(cData.companies);
        setError(null);
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError(err instanceof Error ? err.message : "Nettverksfeil ved lasting av teser.");
      });

    return () => controller.abort();
  }, [dataVersion]);

  const indexFundTickers = useMemo(() => {
    const set = new Set<string>();
    for (const c of companiesData ?? []) {
      if (c.company.asset_type === "index_fund") {
        set.add(c.company.ticker.toUpperCase());
      }
    }
    return set;
  }, [companiesData]);

  const enrichedTheses: EnrichedThesisRow[] = useMemo(() => {
    const impactByTicker = new Map<string, { impact: ThesisImpact; period: string }>();
    for (const c of companiesData ?? []) {
      if (c.quarters.latest) {
        impactByTicker.set(c.company.ticker.toUpperCase(), {
          impact: c.quarters.latest.thesis_impact,
          period: c.quarters.latest.period,
        });
      }
    }
    return (thesesData?.theses ?? [])
      .filter((t) => !indexFundTickers.has(t.ticker.toUpperCase()))
      .map((t) => {
        const latest = impactByTicker.get(t.ticker.toUpperCase());
        return {
          ...t,
          latestImpact: latest?.impact ?? null,
          latestQuarterPeriod: latest?.period ?? null,
        };
      });
  }, [thesesData, companiesData, indexFundTickers]);

  const counts = useMemo(() => {
    const portfolio = enrichedTheses.filter((t) => t.status === "portfolio").length;
    const watchlist = enrichedTheses.filter((t) => t.status === "watchlist").length;
    const stale = enrichedTheses.filter((t) => t.isStale).length;
    return { all: enrichedTheses.length, portfolio, watchlist, stale };
  }, [enrichedTheses]);

  const filteredTheses = useMemo(() => {
    if (filter === "portfolio") return enrichedTheses.filter((t) => t.status === "portfolio");
    if (filter === "watchlist") return enrichedTheses.filter((t) => t.status === "watchlist");
    if (filter === "stale") return enrichedTheses.filter((t) => t.isStale);
    return enrichedTheses;
  }, [enrichedTheses, filter]);

  const filteredDecisionLog = useMemo(() => {
    const log = (thesesData?.decisionLog ?? []).filter(
      (entry) => !indexFundTickers.has(entry.ticker.toUpperCase())
    );
    const q = logSearch.trim().toLowerCase();
    return log.filter((entry) => {
      if (logTickerFilter !== "all" && entry.ticker !== logTickerFilter) return false;
      if (!q) return true;
      return (
        entry.ticker.toLowerCase().includes(q) ||
        entry.companyName.toLowerCase().includes(q) ||
        entry.action.toLowerCase().includes(q) ||
        entry.details.toLowerCase().includes(q) ||
        entry.note.toLowerCase().includes(q)
      );
    });
  }, [thesesData, logTickerFilter, logSearch, indexFundTickers]);

  const columns: DataTableColumn<EnrichedThesisRow>[] = useMemo(
    () => [
      {
        key: "ticker",
        header: "Selskap",
        sortable: true,
        sortValue: (t) => t.ticker,
        render: (t) => (
          <div>
            <div className="flex items-center gap-2">
              <span className="font-semibold text-primary">{t.ticker}</span>
              <span className="text-[11px] text-muted">
                {t.status === "portfolio" ? "Portefølje" : "Watchlist"}
              </span>
            </div>
            <div className="text-[11.5px] text-secondary truncate max-w-[160px]">
              {t.companyName}
            </div>
          </div>
        ),
      },
      {
        key: "weight",
        header: "Vekt",
        align: "right",
        sortable: true,
        sortValue: (t) => t.actualWeightPct,
        render: (t) =>
          t.actualWeightPct > 0 ? (
            <span className="font-medium text-primary">
              {formatPercent(t.actualWeightPct, 1)}
            </span>
          ) : (
            <span className="text-muted">–</span>
          ),
      },
      {
        key: "coreThesis",
        header: "Kjernetese",
        render: (t) => {
          const clean = stripMarkdownSyntax(t.coreThesis || "");
          return (
            <span
              className="block truncate max-w-[340px] text-[12.5px] text-secondary"
              title={clean || undefined}
            >
              {clean || <span className="text-muted">Ikke utfylt</span>}
            </span>
          );
        },
      },
      {
        key: "thesisCheck",
        header: "Tese-sjekk",
        align: "center",
        sortable: true,
        sortValue: (t) => t.latestImpact ?? "",
        render: (t) =>
          t.latestImpact ? (
            <div className="inline-flex items-center gap-1.5">
              <Badge variant={getThesisImpactVariant(t.latestImpact)}>{t.latestImpact}</Badge>
              {t.latestQuarterPeriod && (
                <span className="text-[11px] text-muted">{t.latestQuarterPeriod}</span>
              )}
            </div>
          ) : (
            <span className="text-muted">–</span>
          ),
      },
      {
        key: "lastUpdated",
        header: "Sist oppdatert",
        align: "right",
        sortable: true,
        sortValue: (t) => t.lastUpdated,
        render: (t) => (
          <div className="inline-flex items-center justify-end gap-1.5">
            {t.isStale && (
              <span
                title={`Sist oppdatert for ${t.daysSinceUpdate ?? ">150"} dager siden — bør gjennomgås`}
                className="text-warning"
              >
                <AlertTriangle className="h-3.5 w-3.5" />
              </span>
            )}
            <div className="text-right">
              <div className={t.isStale ? "text-warning font-medium" : "text-primary"}>
                {formatShortDate(t.lastUpdated)}
              </div>
              {t.daysSinceUpdate !== null && (
                <div className="text-[11px] text-muted">{t.daysSinceUpdate} d siden</div>
              )}
            </div>
          </div>
        ),
      },
    ],
    []
  );

  if (error && !thesesData) {
    return (
      <PageContainer>
        <Card>
          <EmptyState title="Kunne ikke laste teser & dagbok" description={error} />
        </Card>
      </PageContainer>
    );
  }

  if (!thesesData) {
    return (
      <PageContainer>
        <TableSkeleton rows={5} cols={6} />
        <CardSkeleton rows={6} />
      </PageContainer>
    );
  }

  return (
    <PageContainer>
      {/* Filter bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <TabPills
          activeId={filter}
          onChange={(id) => setFilter(id as ThesisFilter)}
          items={[
            { id: "all", label: "Alle teser", count: counts.all },
            { id: "portfolio", label: "Portefølje", count: counts.portfolio },
            { id: "watchlist", label: "Watchlist", count: counts.watchlist },
            { id: "stale", label: "Bør gjennomgås (>150 d)", count: counts.stale },
          ]}
        />
      </div>

      {/* Top: Theses overview table */}
      <Card
        title="Investeringsteser"
        subtitle="Klikk på et selskap for å lese eller redigere thesis.md direkte"
        noPadding
      >
        <DataTable
          data={filteredTheses}
          columns={columns}
          rowKey={(t) => t.ticker}
          defaultSortKey="weight"
          defaultSortDirection="desc"
          onRowClick={(t) =>
            router.push(`/companies/${encodeURIComponent(t.ticker)}?tab=thesis`)
          }
          emptyMessage="Ingen teser matcher valgt filter."
        />
      </Card>

      {/* Bottom: Unified chronological decision log */}
      <Card
        title="Samlet beslutningslogg"
        subtitle="Kronologisk dagbok på tvers av alle selskaper — oppdateres automatisk ved handler med begrunnelse"
        action={
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={logTickerFilter}
              onChange={(e) => setLogTickerFilter(e.target.value)}
              aria-label="Filtrer beslutningslogg på selskap"
              className="h-8 px-2.5 rounded-[6px] bg-control border border-hairline text-[12px] text-primary focus:outline-none focus:border-accent"
            >
              <option value="all">Alle selskaper</option>
              {enrichedTheses.map((t) => (
                <option key={t.ticker} value={t.ticker}>
                  {t.ticker}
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
                value={logSearch}
                onChange={(e) => setLogSearch(e.target.value)}
                placeholder="Søk i dagbok..."
                aria-label="Søk i beslutningslogg"
                className="h-8 w-[180px] sm:w-[220px] pl-8 pr-2.5 rounded-[6px] bg-control border border-hairline text-[12px] text-primary placeholder:text-muted focus:outline-none focus:border-accent"
              />
            </div>
          </div>
        }
        noPadding
      >
        {filteredDecisionLog.length === 0 ? (
          <EmptyState
            icon={<BookOpen className="h-5 w-5" />}
            title="Ingen oppføringer i beslutningsloggen"
            description="Registrer en handel med begrunnelse eller legg til punkter under ## Beslutningslogg i thesis.md."
          />
        ) : (
          <ul className="divide-y divide-divider">
            {filteredDecisionLog.map((entry, idx) => (
              <li
                key={`${entry.ticker}-${entry.date}-${idx}`}
                className="px-4 py-3 hover:bg-hover/40 transition-colors flex flex-col sm:flex-row sm:items-baseline justify-between gap-2"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
                    <span className="text-muted tabular-nums-lining w-[92px] shrink-0">
                      {formatShortDate(entry.date)}
                    </span>
                    <Link
                      href={`/companies/${encodeURIComponent(entry.ticker)}?tab=thesis`}
                      className="font-semibold text-primary hover:text-accent-text transition-colors"
                    >
                      {entry.ticker}
                    </Link>
                    <Badge
                      variant={
                        entry.action.toLowerCase().includes("salg")
                          ? "negative"
                          : entry.action.toLowerCase().includes("kjøp") ||
                              entry.action.toLowerCase().includes("utbytte")
                            ? "positive"
                            : "neutral"
                      }
                    >
                      {entry.action}
                    </Badge>
                    {entry.details && (
                      <span className="text-[12px] text-secondary tabular-nums-lining">
                        ({entry.details})
                      </span>
                    )}
                  </div>
                  {entry.note && (
                    <p className="text-[12.5px] text-secondary leading-relaxed sm:pl-[100px]">
                      <InlineMarkdown text={entry.note} />
                    </p>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </PageContainer>
  );
}
