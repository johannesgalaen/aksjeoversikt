import { NextRequest, NextResponse } from 'next/server';
import { handleApiError } from '@/lib/api-helpers';
import { sanitizeTicker } from '@/lib/data-dir';
import { loadDividendsResponse } from '@/lib/loader';
import { companyDividendsConfigSchema } from '@/lib/schemas';
import {
  NotFoundError,
  readCompany,
  readDividendsConfig,
  writeDividendsConfig,
} from '@/lib/storage';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

interface RouteContext {
  params: Promise<{ ticker: string }>;
}

export async function PUT(
  request: NextRequest,
  context: RouteContext
): Promise<NextResponse> {
  try {
    const { ticker: rawTicker } = await context.params;
    const ticker = sanitizeTicker(decodeURIComponent(rawTicker));

    const company = await readCompany(ticker);
    if (!company) {
      throw new NotFoundError(`Fant ikke selskap med ticker "${ticker}".`);
    }

    const body = (await request.json()) as Record<string, unknown>;
    const existing = await readDividendsConfig(ticker);

    const merged = {
      ...(existing ?? {}),
      ...body,
      ticker,
      ...(typeof body.frequency === 'string' && !body.frequency_source
        ? { frequency_source: 'manual' as const }
        : {}),
      currency:
        typeof body.currency === 'string'
          ? body.currency
          : existing?.currency ?? company.currency,
    };

    const validated = companyDividendsConfigSchema.parse(merged);
    const saved = await writeDividendsConfig(validated);
    const divResp = await loadDividendsResponse();
    const dividendSummary =
      divResp.stocks.find((s) => s.ticker.toUpperCase() === ticker) ?? null;

    return NextResponse.json({
      dividendsConfig: saved,
      dividendSummary,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
