"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  BookmarkPlus,
  Check,
  ExternalLink,
  FileText,
  Newspaper,
  Search,
  Sparkles,
} from "lucide-react";
import { PageContainer } from "@/components/shell";
import {
  Badge,
  Button,
  Card,
  CardSkeleton,
  EmptyState,
  TabPills,
} from "@/components/ui";
import {
  MarkdownContent,
  formatShortDate,
  getNewsCategoryLabel,
  getNewsCategoryVariant,
} from "@/components/shared";
import { useAppState } from "@/contexts/AppStateContext";
import { useToast } from "@/contexts/ToastContext";
import type { BriefDocument, DataSourceBadge, MarketDataSource, NewsItem } from "@/lib/types";

interface NewsApiResponse {
  dataSource: DataSourceBadge;
  items: NewsItem[];
  briefs: BriefDocument[];
  updatedAt: string;
  source: MarketDataSource;
  isStale: boolean;
}

type MainTab = "feed" | "briefs";
type FeedFilter = "all" | "portfolio" | "watchlist" | "regulatory" | "insider" | "news";

function extractIsoWeekBadge(brief: BriefDocument): string | null {
  const match =
    brief.filename.match(/(\d{4}-W\d{2})/i) ?? brief.slug.match(/(\d{4}-W\d{2})/i);
  return match ? match[1].toUpperCase() : null;
}

export function NewsPage() {
  const { dataVersion, bumpDataVersion } = useAppState();
  const toast = useToast();

  const [data, setData] = useState<NewsApiResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mainTab, setMainTab] = useState<MainTab>("feed");
  const [feedFilter, setFeedFilter] = useState<FeedFilter>("all");
  const [tickerFilter, setTickerFilter] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [selectedBriefSlug, setSelectedBriefSlug] = useState<string | null>(null);
  const [generatingBrief, setGeneratingBrief] = useState(false);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [savedIds, setSavedIds] = useState<Record<string, boolean>>({});

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/news", { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error ?? "Kunne ikke laste nyheter og AI-briefer.");
        }
        return res.json() as Promise<NewsApiResponse>;
      })
      .then((payload) => {
        setData(payload);
        setError(null);
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError(err instanceof Error ? err.message : "Nettverksfeil ved lasting av nyheter.");
      });

    return () => controller.abort();
  }, [dataVersion]);

  const tickerOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of data?.items ?? []) {
      map.set(item.ticker, item.companyName);
    }
    return Array.from(map.entries()).sort(([a], [b]) => a.localeCompare(b));
  }, [data]);

  const filteredItems = useMemo(() => {
    const list = data?.items ?? [];
    const q = search.trim().toLowerCase();

    return list.filter((item) => {
      if (feedFilter === "portfolio" && item.companyStatus !== "portfolio") return false;
      if (feedFilter === "watchlist" && item.companyStatus !== "watchlist") return false;
      if (
        (feedFilter === "regulatory" || feedFilter === "insider" || feedFilter === "news") &&
        item.category !== feedFilter
      ) {
        return false;
      }
      if (tickerFilter !== "all" && item.ticker !== tickerFilter) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.summary.toLowerCase().includes(q) ||
        item.ticker.toLowerCase().includes(q) ||
        item.companyName.toLowerCase().includes(q) ||
        item.source.toLowerCase().includes(q)
      );
    });
  }, [data, feedFilter, tickerFilter, search]);

  const activeBrief = useMemo(() => {
    const briefs = data?.briefs ?? [];
    if (briefs.length === 0) return null;
    if (selectedBriefSlug) {
      return briefs.find((b) => b.slug === selectedBriefSlug) ?? briefs[0];
    }
    return briefs[0];
  }, [data, selectedBriefSlug]);

  const handleGenerateWeeklyBrief = async () => {
    setGeneratingBrief(true);
    try {
      const res = await fetch("/api/news/generate-brief", {
        method: "POST",
      });
      const body = (await res.json().catch(() => ({}))) as {
        brief?: BriefDocument;
        filename?: string;
        usedAi?: boolean;
        signalCount?: number;
        error?: string;
      };

      if (!res.ok || !body.brief) {
        toast.error(
          "Kunne ikke generere AI-brief",
          body.error ?? "Ukjent feil ved generering av ukentlig brief."
        );
        return;
      }

      const generated = body.brief;
      setData((prev) => {
        if (!prev) return prev;
        const nextBriefs = [
          generated,
          ...prev.briefs.filter((b) => b.slug !== generated.slug),
        ].sort((a, b) => b.frontmatter.date.localeCompare(a.frontmatter.date));
        return { ...prev, briefs: nextBriefs };
      });
      setSelectedBriefSlug(generated.slug);
      setMainTab("briefs");

      const filename = body.filename ?? generated.filename;
      const signalSuffix =
        typeof body.signalCount === "number" ? ` · ${body.signalCount} høysignal-hendelser` : "";
      const modeSuffix = body.usedAi ? " (Gemini AI)" : " (nøkkelfri)";
      toast.success("Ukens AI-brief generert", `${filename} lagret${signalSuffix}${modeSuffix}.`);
      bumpDataVersion();
    } catch {
      toast.error("Nettverksfeil", "Kunne ikke generere ukentlig AI-brief.");
    } finally {
      setGeneratingBrief(false);
    }
  };

  const handleSaveToNote = async (item: NewsItem) => {
    setSavingId(item.id);
    try {
      const res = await fetch("/api/news/save-note", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ticker: item.ticker,
          title: item.title,
          date: item.publishedAt.slice(0, 10),
          url: item.url || undefined,
          source: item.source,
          summary: item.summary,
          section: "news_notes",
        }),
      });

      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error("Kunne ikke lagre til selskapsnotat", body.error);
        return;
      }

      setSavedIds((prev) => ({ ...prev, [item.id]: true }));
      toast.success(
        "Lagret til selskapsnotat",
        `Lagt til under Nyhetsnotater i ${item.ticker}/thesis.md.`
      );
      bumpDataVersion();
    } catch {
      toast.error("Nettverksfeil", "Kunne ikke lagre nyhetsnotat.");
    } finally {
      setSavingId(null);
    }
  };

  if (error && !data) {
    return (
      <PageContainer>
        <Card>
          <EmptyState title="Kunne ikke laste nyheter" description={error} />
        </Card>
      </PageContainer>
    );
  }

  if (!data) {
    return (
      <PageContainer>
        <CardSkeleton rows={8} />
      </PageContainer>
    );
  }

  return (
    <PageContainer>
      {/* Top mode switcher: Live feed vs AI-brief */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <TabPills
          activeId={mainTab}
          onChange={(id) => setMainTab(id as MainTab)}
          items={[
            {
              id: "feed",
              label: "Live feed",
              count: data.items.length,
              icon: <Newspaper className="h-3.5 w-3.5" />,
            },
            {
              id: "briefs",
              label: "AI-brief",
              count: data.briefs.length,
              icon: <FileText className="h-3.5 w-3.5" />,
            },
          ]}
        />

        <div className="flex flex-wrap items-center gap-3">
          {mainTab === "briefs" && (
            <Button
              size="sm"
              variant="primary"
              data-testid="generate-weekly-brief-btn"
              loading={generatingBrief}
              leftIcon={<Sparkles className="h-3.5 w-3.5" />}
              onClick={handleGenerateWeeklyBrief}
            >
              Generer ukens AI-brief
            </Button>
          )}
          <div className="text-[11.5px] text-muted tabular-nums-lining">
            Oppdatert {formatShortDate(data.updatedAt)} · Kilde: {data.source}
            {data.isStale ? " (lokal cache/fallback)" : ""}
          </div>
        </div>
      </div>

      {mainTab === "feed" ? (
        <>
          {/* Filter controls */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <TabPills
              size="sm"
              activeId={feedFilter}
              onChange={(id) => setFeedFilter(id as FeedFilter)}
              items={[
                { id: "all", label: "Alle" },
                { id: "portfolio", label: "Portefølje" },
                { id: "watchlist", label: "Watchlist" },
                { id: "regulatory", label: "Børsmelding" },
                { id: "insider", label: "Innsidehandel" },
                { id: "news", label: "Nyhet" },
              ]}
            />

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={tickerFilter}
                onChange={(e) => setTickerFilter(e.target.value)}
                aria-label="Velg selskap"
                className="h-8 px-2.5 rounded-[6px] bg-surface border border-hairline text-[12.5px] text-primary focus:outline-none focus:border-accent"
              >
                <option value="all">Alle selskaper</option>
                {tickerOptions.map(([ticker, name]) => (
                  <option key={ticker} value={ticker}>
                    {ticker} — {name}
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
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Søk i nyheter..."
                  aria-label="Søk i nyheter"
                  className="h-8 w-[200px] sm:w-[240px] pl-8 pr-2.5 rounded-[6px] bg-surface border border-hairline text-[12.5px] text-primary placeholder:text-muted focus:outline-none focus:border-accent"
                />
              </div>
            </div>
          </div>

          <Card noPadding>
            {filteredItems.length === 0 ? (
              <EmptyState
                icon={<Newspaper className="h-5 w-5" />}
                title="Ingen nyheter matcher filteret"
                description="Prøv et annet filter eller tøm søkefeltet for å se flere børsmeldinger og nyheter."
              />
            ) : (
              <ul className="divide-y divide-divider">
                {filteredItems.map((item) => {
                  const isSaved = Boolean(savedIds[item.id]);
                  return (
                    <li
                      key={item.id}
                      className="px-4 py-3.5 hover:bg-hover/40 transition-colors flex flex-col sm:flex-row sm:items-start justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2 text-[11.5px]">
                          <Link
                            href={`/companies/${encodeURIComponent(item.ticker)}?tab=news`}
                            className="font-semibold text-primary hover:text-accent-text transition-colors"
                          >
                            {item.ticker}
                          </Link>
                          <Badge variant={getNewsCategoryVariant(item.category)}>
                            {getNewsCategoryLabel(item.category)}
                          </Badge>
                          <span className="text-muted">·</span>
                          <span className="text-secondary">{item.source}</span>
                          <span className="text-muted">·</span>
                          <span className="text-muted tabular-nums-lining">
                            {formatShortDate(item.publishedAt)}
                          </span>
                        </div>

                        <div>
                          {item.url ? (
                            <a
                              href={item.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 text-[13.5px] font-medium text-primary hover:text-accent-text transition-colors"
                            >
                              <span>{item.title}</span>
                              <ExternalLink className="h-3 w-3 shrink-0 opacity-70" />
                            </a>
                          ) : (
                            <div className="text-[13.5px] font-medium text-primary">
                              {item.title}
                            </div>
                          )}
                        </div>

                        {item.summary && (
                          <p className="text-[12.5px] text-secondary leading-relaxed max-w-3xl">
                            {item.summary}
                          </p>
                        )}
                      </div>

                      <div className="shrink-0 flex items-center gap-2">
                        <Button
                          size="xs"
                          variant={isSaved ? "secondary" : "ghost"}
                          loading={savingId === item.id}
                          disabled={isSaved}
                          leftIcon={
                            isSaved ? (
                              <Check className="h-3 w-3 text-accent-text" />
                            ) : (
                              <BookmarkPlus className="h-3.5 w-3.5" />
                            )
                          }
                          onClick={() => handleSaveToNote(item)}
                        >
                          {isSaved ? "Lagret" : "Lagre til notat"}
                        </Button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </>
      ) : (
        /* AI-brief reader */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          <Card
            title="AI-briefer"
            subtitle="Lokale Markdown-oppsummeringer fra briefs/"
            className="lg:col-span-4"
            noPadding
          >
            {data.briefs.length === 0 ? (
              <EmptyState
                icon={<FileText className="h-5 w-5" />}
                title="Ingen AI-briefer funnet"
                description="Generer ukens støyfrie porteføljebrief basert på børsmeldinger, innsidehandler og utbytteendringer."
                action={
                  <Button
                    size="sm"
                    variant="primary"
                    loading={generatingBrief}
                    leftIcon={<Sparkles className="h-3.5 w-3.5" />}
                    onClick={handleGenerateWeeklyBrief}
                  >
                    Generer ukens AI-brief
                  </Button>
                }
              />
            ) : (
              <ul className="divide-y divide-divider">
                {data.briefs.map((brief) => {
                  const isActive = activeBrief?.slug === brief.slug;
                  const weekBadge = extractIsoWeekBadge(brief);
                  return (
                    <li key={brief.slug}>
                      <button
                        type="button"
                        onClick={() => setSelectedBriefSlug(brief.slug)}
                        className={`w-full text-left px-4 py-3 transition-colors cursor-pointer ${
                          isActive ? "bg-control-active" : "hover:bg-hover"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-[11.5px] text-muted tabular-nums-lining">
                          <div className="flex items-center gap-1.5 min-w-0">
                            {weekBadge && (
                              <Badge variant="neutral" className="font-mono text-[10.5px]">
                                {weekBadge}
                              </Badge>
                            )}
                            <span>{formatShortDate(brief.frontmatter.date)}</span>
                          </div>
                          <span className="truncate">{brief.frontmatter.author}</span>
                        </div>
                        <div className="text-[13px] font-semibold text-primary mt-1 leading-snug">
                          {brief.frontmatter.title}
                        </div>
                        {brief.frontmatter.tickers.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1 mt-2">
                            {brief.frontmatter.tickers.map((t) => (
                              <span
                                key={t}
                                className="px-1.5 py-0.5 rounded-[4px] bg-surface border border-hairline text-[10.5px] text-secondary font-medium"
                              >
                                {t}
                              </span>
                            ))}
                          </div>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>

          <Card
            className="lg:col-span-8"
            title={activeBrief?.frontmatter.title ?? "Velg en brief"}
            subtitle={
              activeBrief
                ? `${formatShortDate(activeBrief.frontmatter.date)} · ${activeBrief.frontmatter.author} · briefs/${activeBrief.filename}`
                : undefined
            }
            action={
              activeBrief && activeBrief.frontmatter.tickers.length > 0 ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  {activeBrief.frontmatter.tickers.map((t) => (
                    <Link
                      key={t}
                      href={`/companies/${encodeURIComponent(t)}`}
                      className="px-2 py-0.5 rounded-[5px] bg-control hover:bg-control-active border border-hairline text-[11.5px] font-medium text-primary transition-colors"
                    >
                      {t}
                    </Link>
                  ))}
                </div>
              ) : undefined
            }
          >
            {activeBrief ? (
              <article className="max-w-3xl">
                <MarkdownContent content={activeBrief.content} />
              </article>
            ) : (
              <EmptyState
                title="Ingen brief valgt"
                description="Velg en AI-brief fra listen til venstre."
              />
            )}
          </Card>
        </div>
      )}
    </PageContainer>
  );
}
