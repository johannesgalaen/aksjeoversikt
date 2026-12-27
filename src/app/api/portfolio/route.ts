import { NextRequest, NextResponse } from 'next/server';
import { handleApiError } from '@/lib/api-helpers';
import { loadPortfolioResponse } from '@/lib/loader';
import { historyRangeSchema, performanceModeSchema } from '@/lib/schemas';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const rawRange = request.nextUrl.searchParams.get('range') ?? '1Y';
    const parsedRange = historyRangeSchema.safeParse(rawRange.toUpperCase());
    const range = parsedRange.success ? parsedRange.data : '1Y';

    const rawMode = request.nextUrl.searchParams.get('mode') ?? 'actual_twr';
    const parsedMode = performanceModeSchema.safeParse(rawMode.toLowerCase());
    const mode = parsedMode.success ? parsedMode.data : 'actual_twr';

    const payload = await loadPortfolioResponse(range, undefined, mode);
    return NextResponse.json(payload);
  } catch (err) {
    return handleApiError(err);
  }
}
