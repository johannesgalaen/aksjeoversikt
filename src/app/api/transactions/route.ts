import { NextRequest, NextResponse } from 'next/server';
import { handleApiError } from '@/lib/api-helpers';
import { getDataSourceBadge, resolveDataDir } from '@/lib/data-dir';
import { deleteTransactionsBatchSchema, newTransactionInputSchema } from '@/lib/schemas';
import {
  appendTransaction,
  deleteTransactionsByIds,
  readAccounts,
  readTransactions,
} from '@/lib/storage';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const dataDir = resolveDataDir();
    const dataSource = getDataSourceBadge(dataDir);
    const [allTransactions, accounts] = await Promise.all([
      readTransactions(dataDir.dir),
      readAccounts(dataDir.dir),
    ]);

    const tickerFilter = request.nextUrl.searchParams.get('ticker')?.trim().toUpperCase();
    const accountFilter = request.nextUrl.searchParams.get('account_id')?.trim();
    const typeFilter = request.nextUrl.searchParams.get('type')?.trim();

    let transactions = allTransactions;
    if (tickerFilter) {
      transactions = transactions.filter((t) => t.ticker.toUpperCase() === tickerFilter);
    }
    if (accountFilter) {
      transactions = transactions.filter((t) => t.account_id === accountFilter);
    }
    if (typeFilter) {
      transactions = transactions.filter((t) => t.type === typeFilter);
    }

    transactions = [...transactions].sort((a, b) => b.date.localeCompare(a.date));

    return NextResponse.json({
      dataSource,
      transactions,
      accounts,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const body: unknown = await request.json();
    const parsed = newTransactionInputSchema.parse(body);
    const result = await appendTransaction(parsed);
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(request: NextRequest): Promise<NextResponse> {
  try {
    const body: unknown = await request.json();
    const parsed = deleteTransactionsBatchSchema.parse(body);
    const result = await deleteTransactionsByIds(parsed.ids);
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
