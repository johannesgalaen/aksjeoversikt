import { NextRequest, NextResponse } from 'next/server';
import { handleApiError } from '@/lib/api-helpers';
import { sanitizeTicker } from '@/lib/data-dir';
import { NotFoundError, readThesisMeta } from '@/lib/storage';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

interface RouteContext {
  params: Promise<{ ticker: string }>;
}

export async function GET(
  _request: NextRequest,
  context: RouteContext
): Promise<NextResponse> {
  try {
    const { ticker: rawTicker } = await context.params;
    const ticker = sanitizeTicker(decodeURIComponent(rawTicker));
    const meta = await readThesisMeta(ticker);
    if (!meta) {
      throw new NotFoundError(`Fant ikke thesis.md for "${ticker}".`);
    }
    return NextResponse.json(meta);
  } catch (err) {
    return handleApiError(err);
  }
}
