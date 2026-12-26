import { NextRequest, NextResponse } from 'next/server';
import { handleApiError } from '@/lib/api-helpers';
import { sanitizeTicker } from '@/lib/data-dir';
import { getQuote } from '@/lib/market-data';
import { valuationConfigSchema } from '@/lib/schemas';
import { NotFoundError, readCompany, readValuation, writeValuation } from '@/lib/storage';
import { computeCompanyValuation } from '@/lib/valuation';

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
    const existing = await readValuation(ticker);

    const merged = existing
      ? {
          ...existing,
          ...body,
          ticker,
          currency: (typeof body.currency === 'string' ? body.currency : existing.currency),
          baseline:
            body.baseline && typeof body.baseline === 'object'
              ? { ...existing.baseline, ...(body.baseline as Record<string, unknown>) }
              : existing.baseline,
          probabilities:
            body.probabilities && typeof body.probabilities === 'object'
              ? { ...existing.probabilities, ...(body.probabilities as Record<string, unknown>) }
              : existing.probabilities,
          driver_model:
            body.driver_model && typeof body.driver_model === 'object'
              ? { ...existing.driver_model, ...(body.driver_model as Record<string, unknown>) }
              : existing.driver_model,
          dcf_model:
            body.dcf_model && typeof body.dcf_model === 'object'
              ? { ...existing.dcf_model, ...(body.dcf_model as Record<string, unknown>) }
              : existing.dcf_model,
          target_price_model:
            body.target_price_model && typeof body.target_price_model === 'object'
              ? {
                  ...existing.target_price_model,
                  ...(body.target_price_model as Record<string, unknown>),
                }
              : existing.target_price_model,
        }
      : { ...body, ticker, currency: company.currency };

    const validated = valuationConfigSchema.parse(merged);
    const saved = await writeValuation(validated);
    const quote = await getQuote(ticker, saved.current_price_override, saved.currency);
    const valuationSummary = computeCompanyValuation(saved, quote.price);

    return NextResponse.json({
      valuation: saved,
      valuationSummary,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
