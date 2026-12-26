import { NextRequest, NextResponse } from 'next/server';
import { handleApiError } from '@/lib/api-helpers';
import { resolveDataDir } from '@/lib/data-dir';
import { parseNordnetCsv } from '@/lib/nordnet-csv';
import { nordnetImportRequestSchema } from '@/lib/schemas';
import {
  appendTransaction,
  readAccounts,
  readAllCompanies,
  readTransactions,
} from '@/lib/storage';
import type { Transaction } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const dataDir = resolveDataDir();
    const [accounts, companies, existingTransactions] = await Promise.all([
      readAccounts(dataDir.dir),
      readAllCompanies(dataDir.dir),
      readTransactions(dataDir.dir),
    ]);

    const contentType = request.headers.get('content-type') ?? '';
    let mode: 'preview' | 'commit' = 'preview';
    let rawCsvInput: string | Buffer = '';
    let defaultAccountId: string | undefined;
    let accountMapping: Record<string, string> | undefined;
    let explicitRows: Array<Omit<Transaction, 'id'>> | undefined;

    if (contentType.includes('multipart/form-data')) {
      const formData = await request.formData();
      const modeVal = formData.get('mode');
      mode = modeVal === 'commit' ? 'commit' : 'preview';
      const defaultAccVal = formData.get('defaultAccountId');
      if (typeof defaultAccVal === 'string' && defaultAccVal.trim()) {
        defaultAccountId = defaultAccVal.trim();
      }
      const file = formData.get('file');
      if (file && typeof file === 'object' && 'arrayBuffer' in file) {
        const ab = await file.arrayBuffer();
        rawCsvInput = Buffer.from(ab);
      } else {
        const csvTextVal = formData.get('csvText');
        if (typeof csvTextVal === 'string') {
          rawCsvInput = csvTextVal;
        }
      }
    } else {
      const body: unknown = await request.json();
      const parsed = nordnetImportRequestSchema.parse(body);
      mode = parsed.mode;
      defaultAccountId = parsed.defaultAccountId;
      accountMapping = parsed.accountMapping;
      explicitRows = parsed.rows;
      if (parsed.csvBase64) {
        rawCsvInput = Buffer.from(parsed.csvBase64, 'base64');
      } else if (parsed.csvText !== undefined) {
        rawCsvInput = parsed.csvText;
      }
    }

    if (mode === 'preview') {
      const preview = parseNordnetCsv(rawCsvInput, {
        accounts,
        companies,
        existingTransactions,
        defaultAccountId,
        accountMapping,
      });
      return NextResponse.json({
        mode: 'preview',
        ...preview,
      });
    }

    // Commit mode: either commit explicit rows (deduped) or parse CSV and commit newRows
    let rowsToCommit: Array<Omit<Transaction, 'id'>> = [];
    let duplicateCount = 0;
    let skippedCount = 0;

    if (explicitRows && explicitRows.length > 0) {
      rowsToCommit = explicitRows;
    } else {
      const preview = parseNordnetCsv(rawCsvInput, {
        accounts,
        companies,
        existingTransactions,
        defaultAccountId,
        accountMapping,
      });
      rowsToCommit = preview.newRows.map((row) => row.transaction);
      duplicateCount = preview.duplicates.length;
      skippedCount = preview.skipped.length;
    }

    const sortedRows = [...rowsToCommit].sort((a, b) => a.date.localeCompare(b.date));
    const committed: Transaction[] = [];

    for (const row of sortedRows) {
      const res = await appendTransaction(row, dataDir.dir);
      committed.push(res.transaction);
    }

    return NextResponse.json({
      mode: 'commit',
      importedCount: committed.length,
      duplicateCount,
      skippedCount,
      transactions: committed,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
