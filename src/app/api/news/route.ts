import { NextRequest, NextResponse } from 'next/server';
import { handleApiError } from '@/lib/api-helpers';
import { getDataSourceBadge, resolveDataDir } from '@/lib/data-dir';
import { getCompanyNews } from '@/lib/market-data';
import { readAllCompanies, readBriefs } from '@/lib/storage';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const dataDir = resolveDataDir();
    const dataSource = getDataSourceBadge(dataDir);
    const tickerParam = request.nextUrl.searchParams.get('ticker')?.trim().toUpperCase();
    const statusParam = request.nextUrl.searchParams.get('status')?.trim().toLowerCase();
    const categoryParam = request.nextUrl.searchParams.get('category')?.trim().toLowerCase();

    const [allCompanies, briefs] = await Promise.all([
      readAllCompanies(dataDir.dir),
      readBriefs(dataDir.dir),
    ]);

    const feed = await getCompanyNews(allCompanies, {
      ticker: tickerParam || undefined,
    });

    let items = feed.items;
    if (statusParam === 'portfolio' || statusParam === 'watchlist') {
      items = items.filter((item) => item.companyStatus === statusParam);
    }
    if (
      categoryParam === 'regulatory' ||
      categoryParam === 'insider' ||
      categoryParam === 'news'
    ) {
      items = items.filter((item) => item.category === categoryParam);
    }

    return NextResponse.json({
      dataSource,
      items,
      briefs,
      updatedAt: feed.updatedAt,
      source: feed.source,
      isStale: feed.isStale,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
