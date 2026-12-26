import { NextResponse } from 'next/server';
import { handleApiError } from '@/lib/api-helpers';
import { loadThesesOverview } from '@/lib/loader';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(): Promise<NextResponse> {
  try {
    const payload = await loadThesesOverview();
    return NextResponse.json(payload);
  } catch (err) {
    return handleApiError(err);
  }
}
