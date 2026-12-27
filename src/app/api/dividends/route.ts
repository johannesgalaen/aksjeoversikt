import { NextRequest, NextResponse } from 'next/server';
import { handleApiError } from '@/lib/api-helpers';
import { loadDividendsResponse } from '@/lib/loader';
import type { DividendSnowballParams } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const sp = request.nextUrl.searchParams;
    const snowballOptions: Partial<DividendSnowballParams> = {};

    const growthRaw = sp.get('growthPct');
    if (growthRaw !== null && growthRaw.trim() !== '') {
      const n = Number(growthRaw);
      if (Number.isFinite(n)) snowballOptions.annualGrowthPct = n;
    }

    const dripRaw = sp.get('drip');
    if (dripRaw !== null) {
      snowballOptions.dripEnabled = dripRaw === 'true' || dripRaw === '1';
    }

    const yearsRaw = sp.get('years');
    if (yearsRaw !== null && yearsRaw.trim() !== '') {
      const n = Number(yearsRaw);
      if (Number.isFinite(n) && n >= 1 && n <= 20) snowballOptions.years = Math.round(n);
    }

    const payload = await loadDividendsResponse(snowballOptions);
    return NextResponse.json(payload);
  } catch (err) {
    return handleApiError(err);
  }
}
