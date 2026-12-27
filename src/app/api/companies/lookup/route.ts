import { NextRequest, NextResponse } from 'next/server';
import { handleApiError } from '@/lib/api-helpers';
import { lookupCompany } from '@/lib/market-data';
import { listCompanyTickers } from '@/lib/storage';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const query =
      request.nextUrl.searchParams.get('ticker') ??
      request.nextUrl.searchParams.get('q') ??
      '';

    if (!query.trim()) {
      return NextResponse.json(
        { error: 'Spørreparameter `ticker` (eller `q`) er påkrevd.' },
        { status: 400 }
      );
    }

    const existingTickers = await listCompanyTickers();
    const result = await lookupCompany(query, existingTickers);

    if (!result.found || !result.company) {
      return NextResponse.json(
        {
          ...result,
          error: `Fant ikke automatiske data for "${query.trim().toUpperCase()}" — fyll inn feltene manuelt.`,
        },
        { status: 404 }
      );
    }

    const price = result.quote?.price ?? null;

    return NextResponse.json({
      ...result,
      // Flat aliases for AddCompanyModal convenience
      ticker: result.company.ticker,
      name: result.company.name,
      exchange: result.company.exchange,
      currency: result.company.currency,
      sector: result.company.sector,
      country: result.company.country,
      asset_type: result.company.asset_type ?? 'equity',
      website: result.company.website,
      ir_url: result.company.ir_url,
      newsweb_issuer: result.company.newsweb_issuer,
      next_earnings_date: result.company.next_earnings_date,
      price,
      currentPrice: price,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
