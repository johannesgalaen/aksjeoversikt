import { NextRequest, NextResponse } from 'next/server';
import { handleApiError } from '@/lib/api-helpers';
import { sanitizeTicker } from '@/lib/data-dir';
import { upsertQuarterInputSchema } from '@/lib/schemas';
import { upsertQuarter } from '@/lib/storage';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

interface RouteContext {
  params: Promise<{ ticker: string }>;
}

async function handleUpsert(
  request: NextRequest,
  context: RouteContext,
  status: number
): Promise<NextResponse> {
  try {
    const { ticker: rawTicker } = await context.params;
    const ticker = sanitizeTicker(decodeURIComponent(rawTicker));
    const body: unknown = await request.json();
    const parsed = upsertQuarterInputSchema.parse(body);
    const result = await upsertQuarter(ticker, parsed);
    return NextResponse.json(result, { status });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(
  request: NextRequest,
  context: RouteContext
): Promise<NextResponse> {
  return handleUpsert(request, context, 201);
}

export async function PUT(
  request: NextRequest,
  context: RouteContext
): Promise<NextResponse> {
  return handleUpsert(request, context, 200);
}
