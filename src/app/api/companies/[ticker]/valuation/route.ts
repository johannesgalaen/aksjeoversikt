import { NextRequest, NextResponse } from 'next/server';
import { handleApiError } from '@/lib/api-helpers';
import { sanitizeTicker } from '@/lib/data-dir';
import { getQuote } from '@/lib/market-data';
import { valuationConfigSchema } from '@/lib/schemas';
import {
  appendDecisionLogBullet,
  appendValuationHistoryEntry,
  NotFoundError,
  readCompany,
  readValuation,
  writeValuation,
} from '@/lib/storage';
import { computeCompanyValuation } from '@/lib/valuation';
import type { ValuationHistoryEntry } from '@/lib/types';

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

    const rawBody = (await request.json()) as Record<string, unknown>;

    // Support both wrapped `{ valuation, comment?, logToThesis? }` AND bare `ValuationConfig`
    const isWrapped =
      rawBody.valuation !== undefined &&
      rawBody.valuation !== null &&
      typeof rawBody.valuation === 'object';

    const body = (isWrapped ? rawBody.valuation : rawBody) as Record<string, unknown>;
    const comment = typeof rawBody.comment === 'string' ? rawBody.comment.trim() : '';
    const logToThesis = rawBody.logToThesis === true;

    const existing = await readValuation(ticker);

    const merged = existing
      ? {
          ...existing,
          ...body,
          ticker,
          currency: typeof body.currency === 'string' ? body.currency : existing.currency,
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

    const validated = valuationConfigSchema.parse({
      ...merged,
      is_evaluated: true,
    });
    const saved = await writeValuation(validated);
    const quote = await getQuote(ticker, saved.current_price_override, saved.currency);
    const valuationSummary = computeCompanyValuation(saved, quote.price, { hasHistory: true });

    const todayIso = new Date().toISOString().slice(0, 10);
    const historyEntry: ValuationHistoryEntry = {
      id: `${todayIso}-${Date.now().toString(36)}`,
      date: todayIso,
      comment: comment || 'Oppdatert verdsettelsesmodell',
      active_model: saved.active_model,
      price_at_save: valuationSummary.currentPrice,
      weighted_cagr_pct: valuationSummary.weightedCagrPct,
      bear_cagr_pct: valuationSummary.bearCagrPct,
      base_cagr_pct: valuationSummary.baseCagrPct,
      bull_cagr_pct: valuationSummary.bullCagrPct,
      dcf_intrinsic_value: valuationSummary.dcf.intrinsicValuePerShare,
      margin_of_safety_pct: valuationSummary.marginOfSafetyPct,
      snapshot: saved,
    };

    const valuationHistory = await appendValuationHistoryEntry(ticker, historyEntry);

    let thesisUpdated = false;
    if (logToThesis) {
      const cagrStr =
        valuationSummary.weightedCagrPct !== null
          ? `${valuationSummary.weightedCagrPct.toFixed(1).replace('.', ',')} % vektet CAGR`
          : 'oppdatert modell';
      const mosStr =
        valuationSummary.marginOfSafetyPct !== null
          ? `, ${valuationSummary.marginOfSafetyPct.toFixed(1).replace('.', ',')} % sikkerhetsmargin`
          : '';
      const priceStr =
        valuationSummary.currentPrice !== null
          ? ` @ ${valuationSummary.currentPrice.toFixed(2).replace('.', ',')} ${saved.currency}`
          : '';
      const modelName =
        saved.active_model === 'driver'
          ? 'Drivermodell'
          : saved.active_model === 'dcf'
            ? 'DCF'
            : 'Målpris';
      const bullet = `- **${todayIso} – Valuation (${modelName}${priceStr}):** ${cagrStr}${mosStr}.${
        comment ? ` ${comment}` : ''
      }`;
      const updated = await appendDecisionLogBullet(ticker, bullet, todayIso);
      thesisUpdated = updated !== null;
    }

    return NextResponse.json({
      valuation: saved,
      valuationSummary,
      historyEntry,
      valuationHistory,
      thesisUpdated,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
