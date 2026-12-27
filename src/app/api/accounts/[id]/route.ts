import { NextRequest, NextResponse } from 'next/server';
import { handleApiError } from '@/lib/api-helpers';
import { updateAccountInputSchema } from '@/lib/schemas';
import { deleteAccount, updateAccount } from '@/lib/storage';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function PATCH(
  request: NextRequest,
  context: RouteContext
): Promise<NextResponse> {
  try {
    const { id } = await context.params;
    const body: unknown = await request.json();
    const parsed = updateAccountInputSchema.parse(body);
    const account = await updateAccount(decodeURIComponent(id), parsed);
    return NextResponse.json({ account });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  request: NextRequest,
  context: RouteContext
): Promise<NextResponse> {
  try {
    const { id } = await context.params;
    const force =
      request.nextUrl.searchParams.get('force') === 'true' ||
      request.nextUrl.searchParams.get('force') === '1';
    const result = await deleteAccount(decodeURIComponent(id), { force });
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
