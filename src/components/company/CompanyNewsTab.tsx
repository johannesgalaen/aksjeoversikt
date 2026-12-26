"use client";

import React, { useState } from "react";
import { BookmarkPlus, Check, ExternalLink, Newspaper } from "lucide-react";
import { Badge, Button, Card, EmptyState } from "@/components/ui";
import {
  formatShortDate,
  getNewsCategoryLabel,
  getNewsCategoryVariant,
} from "@/components/shared";
import { useAppState } from "@/contexts/AppStateContext";
import { useToast } from "@/contexts/ToastContext";
import type { CompanyDetailResponse, NewsItem } from "@/lib/types";

export interface CompanyNewsTabProps {
  data: CompanyDetailResponse;
}

export function CompanyNewsTab({ data }: CompanyNewsTabProps) {
  const { bumpDataVersion } = useAppState();
  const toast = useToast();

  const [savingId, setSavingId] = useState<string | null>(null);
  const [savedIds, setSavedIds] = useState<Record<string, boolean>>({});

  const handleSaveToNote = async (item: NewsItem) => {
    setSavingId(item.id);
    try {
      const res = await fetch("/api/news/save-note", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ticker: data.company.ticker,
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
        toast.error("Kunne ikke lagre til notat", body.error);
        return;
      }

      setSavedIds((prev) => ({ ...prev, [item.id]: true }));
      toast.success(
        "Lagret til selskapsnotat",
        `Lagt til under Nyhetsnotater i ${data.company.ticker}/thesis.md.`
      );
      bumpDataVersion();
    } catch {
      toast.error("Nettverksfeil", "Kunne ikke lagre nyhetsnotat.");
    } finally {
      setSavingId(null);
    }
  };

  return (
    <Card
      title={`Nyheter & børsmeldinger — ${data.company.ticker}`}
      subtitle="Filtrert feed fra NewsWeb / RSS · Lagre viktige meldinger rett til thesis.md"
      noPadding
    >
      {data.news.length === 0 ? (
        <EmptyState
          icon={<Newspaper className="h-5 w-5" />}
          title="Ingen nyheter funnet akkurat nå"
          description="Det er ingen ferske børsmeldinger eller RSS-nyheter tilgjengelig for dette selskapet."
        />
      ) : (
        <ul className="divide-y divide-divider">
          {data.news.map((item) => {
            const isSaved = Boolean(savedIds[item.id]);
            return (
              <li
                key={item.id}
                className="px-4 py-3.5 hover:bg-hover/40 transition-colors flex flex-col sm:flex-row sm:items-start justify-between gap-3"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-[11.5px]">
                    <Badge variant={getNewsCategoryVariant(item.category)}>
                      {getNewsCategoryLabel(item.category)}
                    </Badge>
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

                <div className="shrink-0">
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
  );
}
