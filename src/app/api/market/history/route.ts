import { NextRequest, NextResponse } from 'next/server';
import { handleApiError } from '@/lib/api-helpers';
import { getPriceHistory } from '@/lib/market-data';
import { historyRangeSchema } from '@/lib/schemas';
import { readCompany, readValuation } from '@/lib/storage';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const ticker = request.nextUrl.searchParams.get('ticker')?.trim().toUpperCase() ?? '';
    if (!ticker) {
      return NextResponse.json({ error: 'Parameter `ticker` er påkrevd.' }, { status: 400 });
    }

    const rawRange = request.nextUrl.searchParams.get('range') ?? '1Y';
    const parsedRange = historyRangeSchema.safeParse(rawRange.toUpperCase());
    const range = parsedRange.success ? parsedRange.data : '1Y';

    let fallbackPrice: number | null = null;
    let fallbackCurrency = 'NOK';

    if (!ticker.startsWith('^') && ticker !== 'OSEBX.OL') {
      try {
        const [comp, val] = await Promise.all([readCompany(ticker), readValuation(ticker)]);
        if (comp) fallbackCurrency = comp.currency;
        if (val?.current_price_override) fallbackPrice = val.current_price_override;
      } catch {
        // Non-local symbol (e.g. external ticker lookup)
      }
    } else if (ticker === '^GSPC') {
      fallbackCurrency = 'USD';
    }

    const history = await getPriceHistory(ticker, range, fallbackPrice, fallbackCurrency);
    return NextResponse.json(history);
  } catch (err) {
    return handleApiError(err);
  }
}
