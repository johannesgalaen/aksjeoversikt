import { NextRequest, NextResponse } from 'next/server';
import { handleApiError } from '@/lib/api-helpers';
import { savingsEventInputSchema } from '@/lib/schemas';
import { applySavingsEvent } from '@/lib/storage';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(
  request: NextRequest,
  context: RouteContext
): Promise<NextResponse> {
  try {
    const { id: rawId } = await context.params;
    const accountId = decodeURIComponent(rawId).trim();
    const body: unknown = await request.json();
    const parsed = savingsEventInputSchema.parse(body);

    const result = await applySavingsEvent(accountId, parsed);
    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    return handleApiError(err);
  }
}
