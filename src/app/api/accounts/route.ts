import { NextRequest, NextResponse } from 'next/server';
import { handleApiError } from '@/lib/api-helpers';
import { getDataSourceBadge, resolveDataDir } from '@/lib/data-dir';
import { createAccountInputSchema } from '@/lib/schemas';
import { createAccount, readAccounts } from '@/lib/storage';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(): Promise<NextResponse> {
  try {
    const dataDir = resolveDataDir();
    const dataSource = getDataSourceBadge(dataDir);
    const accounts = await readAccounts(dataDir.dir);
    return NextResponse.json({
      dataSource,
      accounts,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const body: unknown = await request.json();
    const parsed = createAccountInputSchema.parse(body);
    const result = await createAccount(parsed);
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
