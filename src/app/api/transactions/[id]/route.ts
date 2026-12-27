import { NextRequest, NextResponse } from 'next/server';
import { handleApiError } from '@/lib/api-helpers';
import { deleteTransactionsByIds } from '@/lib/storage';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function DELETE(
  _request: NextRequest,
  context: RouteContext
): Promise<NextResponse> {
  try {
    const { id } = await context.params;
    const decodedId = decodeURIComponent(id);
    const result = await deleteTransactionsByIds([decodedId]);
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
