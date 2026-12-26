"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { CalendarDays, Check, CheckCircle2, Clock } from "lucide-react";
import { PageContainer } from "@/components/shell";
import {
  Badge,
  Button,
  Card,
  CardSkeleton,
  EmptyState,
  TabPills,
  formatPercent,
} from "@/components/ui";
import {
  daysUntilIso,
  formatCountdownLabel,
  formatShortDate,
  getThesisImpactVariant,
  signedToneClass,
} from "@/components/shared";
import { useAppState } from "@/contexts/AppStateContext";
import { useToast } from "@/contexts/ToastContext";
import type {
  CompanyOverviewItem,
  DataSourceBadge,
  QuarterMetricEntry,
} from "@/lib/types";

interface CompaniesApiResponse {
  dataSource: DataSourceBadge;
  companies: CompanyOverviewItem[];
}

interface RecentQuarterRow {
  ticker: string;
  companyName: string;
  status: "portfolio" | "watchlist";
  currency: string;
  quarter: QuarterMetricEntry;
}

type ReviewFilter = "all" | "unreviewed" | "reviewed";

export function CalendarPage() {
  const { dataVersion, bumpDataVersion } = useAppState();
  const toast = useToast();

  const [companies, setCompanies] = useState<CompanyOverviewItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reviewFilter, setReviewFilter] = useState<ReviewFilter>("all");
  const [updatingKey, setUpdatingKey] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/companies", { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error ?? "Kunne ikke laste kvartalskalender.");
        }
        return res.json() as Promise<CompaniesApiResponse>;
      })
      .then((payload) => {
        setCompanies(payload.companies);
        setError(null);
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError(err instanceof Error ? err.message : "Nettverksfeil ved lasting av kalender.");
      });

    return () => controller.abort();
  }, [dataVersion]);

  const upcoming = useMemo(() => {
    return (companies ?? [])
      .filter((c) => Boolean(c.company.next_earnings_date))
      .map((c) => ({
        item: c,
        date: c.company.next_earnings_date as string,
        daysUntil: daysUntilIso(c.company.next_earnings_date),
      }))
      .sort((a, b) => a.date.localeCompare(b.date));
  }, [companies]);

  const recentQuarters: RecentQuarterRow[] = useMemo(() => {
    const rows: RecentQuarterRow[] = [];
    for (const c of companies ?? []) {
      for (const q of c.quarters.entries) {
        rows.push({
          ticker: c.company.ticker,
          companyName: c.company.name,
          status: c.company.status,
          currency: c.company.currency,
          quarter: q,
        });
      }
    }
    return rows.sort((a, b) => b.quarter.date.localeCompare(a.quarter.date));
  }, [companies]);

  const unreviewedCount = useMemo(
    () => recentQuarters.filter((r) => !r.quarter.reviewed).length,
    [recentQuarters]
  );

  const filteredRecent = useMemo(() => {
    if (reviewFilter === "unreviewed") {
      return recentQuarters.filter((r) => !r.quarter.reviewed);
    }
    if (reviewFilter === "reviewed") {
      return recentQuarters.filter((r) => r.quarter.reviewed);
    }
    return recentQuarters;
  }, [recentQuarters, reviewFilter]);

  const handleToggleReviewed = async (row: RecentQuarterRow) => {
    const key = `${row.ticker}-${row.quarter.period}`;
    const nextReviewed = !row.quarter.reviewed;
    setUpdatingKey(key);
    try {
      const res = await fetch(
        `/api/companies/${encodeURIComponent(row.ticker)}/quarters`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            period: row.quarter.period,
            reviewed: nextReviewed,
          }),
        }
      );

      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        toast.error("Kunne ikke oppdatere status", body.error);
        return;
      }

      setCompanies((prev) => {
        if (!prev) return prev;
        return prev.map((c) => {
          if (c.company.ticker !== row.ticker) return c;
          const nextEntries = c.quarters.entries.map((q) =>
            q.period === row.quarter.period ? { ...q, reviewed: nextReviewed } : q
          );
          return {
            ...c,
            quarters: {
              ...c.quarters,
              entries: nextEntries,
              unreviewedCount: nextEntries.filter((q) => !q.reviewed).length,
            },
          };
        });
      });

      toast.success(
        nextReviewed ? "Markert som gjennomgått" : "Markert som ulest",
        `${row.ticker} ${row.quarter.period}`
      );
      bumpDataVersion();
    } catch {
      toast.error("Nettverksfeil", "Kunne ikke lagre gjennomgått-status.");
    } finally {
      setUpdatingKey(null);
    }
  };

  if (error && !companies) {
    return (
      <PageContainer>
        <Card>
          <EmptyState title="Kunne ikke laste kvartalskalender" description={error} />
        </Card>
      </PageContainer>
    );
  }

  if (!companies) {
    return (
      <PageContainer>
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          <div className="xl:col-span-5">
            <CardSkeleton rows={6} />
          </div>
          <div className="xl:col-span-7">
            <CardSkeleton rows={8} />
          </div>
        </div>
      </PageContainer>
    );
  }

  return (
    <PageContainer>
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* Left: Kommende rapportdatoer */}
        <Card
          title="Kommende rapportdatoer"
          subtitle="Kronologisk oversikt over planlagte kvartalsrapporter"
          action={<Badge variant="neutral">{upcoming.length}</Badge>}
          className="xl:col-span-5"
          noPadding
        >
          {upcoming.length === 0 ? (
            <EmptyState
              icon={<CalendarDays className="h-5 w-5" />}
              title="Ingen planlagte rapportdatoer"
              description="Legg inn next_earnings_date i company.yaml for å følge kommende rapporter her."
            />
          ) : (
            <ul className="divide-y divide-divider">
              {upcoming.map(({ item, date, daysUntil }) => {
                const isSoon = daysUntil !== null && daysUntil >= 0 && daysUntil <= 30;
                return (
                  <li key={item.company.ticker}>
                    <Link
                      href={`/companies/${encodeURIComponent(item.company.ticker)}?tab=quarters`}
                      className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-hover transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-[13px] text-primary">
                            {item.company.ticker}
                          </span>
                          <span className="text-[11px] text-muted">
                            {item.company.status === "portfolio" ? "Portefølje" : "Watchlist"}
                          </span>
                        </div>
                        <div className="text-[12px] text-secondary truncate mt-0.5">
                          {item.company.name}
                        </div>
                      </div>

                      <div className="text-right shrink-0 tabular-nums-lining">
                        <div className="text-[12.5px] font-medium text-primary">
                          {formatShortDate(date)}
                        </div>
                        <div className="mt-0.5 flex justify-end">
                          <Badge variant={isSoon ? "warning" : "neutral"}>
                            <Clock className="h-3 w-3" />
                            <span>{formatCountdownLabel(daysUntil)}</span>
                          </Badge>
                        </div>
                      </div>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        {/* Right: Nylige rapporter med Gjennomgått / Marker lest */}
        <Card
          title="Nylige rapporter"
          subtitle="Marker rapporter som gjennomgått etter kvartalsgjennomgang"
          action={
            <TabPills
              size="sm"
              activeId={reviewFilter}
              onChange={(id) => setReviewFilter(id as ReviewFilter)}
              items={[
                { id: "all", label: "Alle", count: recentQuarters.length },
                { id: "unreviewed", label: "Ulest", count: unreviewedCount },
                {
                  id: "reviewed",
                  label: "Gjennomgått",
                  count: recentQuarters.length - unreviewedCount,
                },
              ]}
            />
          }
          className="xl:col-span-7"
          noPadding
        >
          {filteredRecent.length === 0 ? (
            <EmptyState
              icon={<CheckCircle2 className="h-5 w-5" />}
              title={
                reviewFilter === "unreviewed"
                  ? "Alle rapporter er gjennomgått"
                  : "Ingen kvartalsrapporter registrert"
              }
              description={
                reviewFilter === "unreviewed"
                  ? "Ingen uleste kvartalsrapporter gjenstår i universet."
                  : "Legg til kvartalstall inne på et selskaps Kvartaler-fane."
              }
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-[12.5px] tabular-nums-lining">
                <thead>
                  <tr className="border-b border-hairline text-secondary text-[11.5px]">
                    <th className="px-3 py-2 text-left font-medium">Selskap</th>
                    <th className="px-3 py-2 text-left font-medium">Periode</th>
                    <th className="px-3 py-2 text-right font-medium">YoY %</th>
                    <th className="px-3 py-2 text-right font-medium">Driftsm.</th>
                    <th className="px-3 py-2 text-center font-medium">Tese-sjekk</th>
                    <th className="px-3 py-2 text-right font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-divider">
                  {filteredRecent.map((row) => {
                    const rowKey = `${row.ticker}-${row.quarter.period}`;
                    const isUpdating = updatingKey === rowKey;
                    return (
                      <tr key={rowKey} className="hover:bg-hover/60 transition-colors">
                        <td className="px-3 py-2.5">
                          <Link
                            href={`/companies/${encodeURIComponent(row.ticker)}?tab=quarters`}
                            className="block group"
                          >
                            <div className="font-semibold text-primary group-hover:text-accent-text transition-colors">
                              {row.ticker}
                            </div>
                            <div className="text-[11px] text-secondary truncate max-w-[150px]">
                              {row.companyName}
                            </div>
                          </Link>
                        </td>
                        <td className="px-3 py-2.5">
                          <Link
                            href={`/companies/${encodeURIComponent(row.ticker)}?tab=quarters`}
                            className="block"
                          >
                            <div className="font-medium text-primary">{row.quarter.period}</div>
                            <div className="text-[11px] text-muted">
                              {formatShortDate(row.quarter.date)}
                            </div>
                          </Link>
                        </td>
                        <td
                          className={`px-3 py-2.5 text-right font-medium ${signedToneClass(
                            row.quarter.yoy_growth_pct
                          )}`}
                        >
                          {row.quarter.yoy_growth_pct !== null
                            ? formatPercent(row.quarter.yoy_growth_pct, 1, true)
                            : "–"}
                        </td>
                        <td className="px-3 py-2.5 text-right text-primary">
                          {row.quarter.operating_margin_pct !== null
                            ? formatPercent(row.quarter.operating_margin_pct, 1)
                            : "–"}
                        </td>
                        <td className="px-3 py-2.5 text-center">
                          <Badge variant={getThesisImpactVariant(row.quarter.thesis_impact)}>
                            {row.quarter.thesis_impact}
                          </Badge>
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <Button
                            size="xs"
                            variant={row.quarter.reviewed ? "secondary" : "primary"}
                            loading={isUpdating}
                            leftIcon={
                              row.quarter.reviewed ? (
                                <Check className="h-3 w-3 text-accent-text" />
                              ) : undefined
                            }
                            onClick={() => handleToggleReviewed(row)}
                          >
                            {row.quarter.reviewed ? "Gjennomgått" : "Marker lest"}
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
    </PageContainer>
  );
}
