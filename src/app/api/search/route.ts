import { NextRequest, NextResponse } from 'next/server';
import { handleApiError } from '@/lib/api-helpers';
import { resolveDataDir } from '@/lib/data-dir';
import { readAccounts, readAllCompanies, readBriefs, readThesis } from '@/lib/storage';
import type { SearchResultItem } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const rawQuery = request.nextUrl.searchParams.get('q') ?? '';
    const q = rawQuery.trim().toLowerCase();
    const dataDir = resolveDataDir();

    const [allCompanies, briefs, accounts] = await Promise.all([
      readAllCompanies(dataDir.dir),
      readBriefs(dataDir.dir),
      readAccounts(dataDir.dir),
    ]);

    const thesesEntries = await Promise.all(
      allCompanies.map(async (c) => ({
        company: c,
        thesis: await readThesis(c.ticker, dataDir.dir),
      }))
    );

    const matchedCompanies = allCompanies
      .filter((c) => {
        if (!q) return true;
        return (
          c.ticker.toLowerCase().includes(q) ||
          c.name.toLowerCase().includes(q) ||
          c.sector.toLowerCase().includes(q) ||
          c.country.toLowerCase().includes(q) ||
          c.tags.some((t) => t.toLowerCase().includes(q))
        );
      })
      .slice(0, 8)
      .map((c) => ({
        ticker: c.ticker,
        name: c.name,
        status: c.status,
        sector: c.sector,
        currency: c.currency,
      }));

    const matchedTheses = q
      ? thesesEntries
          .filter(({ company, thesis }) => {
            if (!thesis) return false;
            return (
              thesis.content.toLowerCase().includes(q) ||
              thesis.frontmatter.conviction.toLowerCase().includes(q) ||
              company.ticker.toLowerCase().includes(q) ||
              company.name.toLowerCase().includes(q)
            );
          })
          .slice(0, 6)
          .map(({ company, thesis }) => ({
            ticker: company.ticker,
            name: company.name,
            snippet: thesis?.sections.coreThesis.slice(0, 120) ?? '',
          }))
      : [];

    const matchedBriefs = briefs
      .filter((b) => {
        if (!q) return false;
        return (
          b.frontmatter.title.toLowerCase().includes(q) ||
          b.content.toLowerCase().includes(q) ||
          b.frontmatter.tickers.some((t) => t.toLowerCase().includes(q))
        );
      })
      .slice(0, 5)
      .map((b) => ({
        id: b.slug,
        title: b.frontmatter.title,
        ticker: b.frontmatter.tickers.join(', '),
        source: `AI-brief · ${b.frontmatter.date}`,
        url: '/news',
      }));

    const results: SearchResultItem[] = [
      ...matchedCompanies.map((c) => ({
        type: 'company' as const,
        id: `company-${c.ticker}`,
        title: `${c.ticker} — ${c.name}`,
        subtitle: c.sector,
        badge: c.status === 'watchlist' ? 'Watchlist' : 'Portefølje',
        href: `/companies/${encodeURIComponent(c.ticker)}`,
      })),
      ...matchedBriefs.map((b) => ({
        type: 'brief' as const,
        id: `brief-${b.id}`,
        title: b.title,
        subtitle: b.source,
        href: '/news',
      })),
      ...accounts
        .filter((a) => q && (a.name.toLowerCase().includes(q) || a.provider.toLowerCase().includes(q)))
        .map((a) => ({
          type: 'account' as const,
          id: `account-${a.id}`,
          title: a.name,
          subtitle: `${a.provider} · ${a.type}`,
          href: '/accounts',
        })),
    ];

    return NextResponse.json({
      query: rawQuery,
      companies: matchedCompanies,
      theses: matchedTheses,
      news: matchedBriefs,
      results,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
