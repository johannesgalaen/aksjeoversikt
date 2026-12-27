import { NextRequest, NextResponse } from 'next/server';
import { handleApiError } from '@/lib/api-helpers';
import { searchCompanies } from '@/lib/market-data';
import { readAllCompanies } from '@/lib/storage';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const query =
      request.nextUrl.searchParams.get('q') ??
      request.nextUrl.searchParams.get('query') ??
      '';

    if (!query.trim()) {
      return NextResponse.json({
        query: '',
        results: [],
        source: 'cache',
        isStale: false,
      });
    }

    const existingCompanies = await readAllCompanies();
    const existingTickers = existingCompanies.map((c) => c.ticker);
    const response = await searchCompanies(query, existingTickers, existingCompanies);

    return NextResponse.json(response);
  } catch (err) {
    return handleApiError(err);
  }
}
