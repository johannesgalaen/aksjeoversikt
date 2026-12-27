import { NextRequest, NextResponse } from 'next/server';
import { handleApiError } from '@/lib/api-helpers';
import { inferFrequencyFromEvents } from '@/lib/dividends';
import { loadCompaniesOverview } from '@/lib/loader';
import { getDividendMarketHistory } from '@/lib/market-data';
import { addCompanyInputSchema } from '@/lib/schemas';
import { addCompany, writeDividendsConfig } from '@/lib/storage';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(): Promise<NextResponse> {
  try {
    const payload = await loadCompaniesOverview();
    return NextResponse.json(payload);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const body: unknown = await request.json();
    const parsed = addCompanyInputSchema.parse(body);
    const bundle = await addCompany(parsed);

    // #24: Best-effort auto-detect dividend frequency from Yahoo dividend history
    if (bundle.company.asset_type !== 'index_fund') {
      try {
        const divHist = await getDividendMarketHistory(
          bundle.company.ticker,
          bundle.company.currency
        );
        if (divHist.events.length >= 2) {
          const inferredFreq = inferFrequencyFromEvents(divHist.events);
          bundle.dividends = await writeDividendsConfig({
            ...bundle.dividends,
            frequency: inferredFreq,
          });
        }
      } catch {
        // Non-fatal if offline or no dividend history
      }
    }

    return NextResponse.json(
      {
        ticker: bundle.company.ticker,
        ...bundle,
      },
      { status: 201 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
