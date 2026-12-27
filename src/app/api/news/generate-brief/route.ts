import { NextResponse } from 'next/server';
import { handleApiError } from '@/lib/api-helpers';
import { generateWeeklyAiBrief } from '@/lib/brief-generator';
import { resolveDataDir } from '@/lib/data-dir';
import { loadDividendsResponse } from '@/lib/loader';
import type { DividendChangeEvent } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(): Promise<NextResponse> {
  try {
    const dataDir = resolveDataDir();
    let recentDividendChanges: DividendChangeEvent[] = [];
    try {
      const divRes = await loadDividendsResponse(undefined, dataDir.dir);
      recentDividendChanges = divRes.recentChanges;
    } catch {
      recentDividendChanges = [];
    }

    const result = await generateWeeklyAiBrief(dataDir.dir, {
      dividendChangesOverride: recentDividendChanges,
    });

    return NextResponse.json(
      {
        brief: result.brief,
        filename: result.filename,
        usedAi: result.usedAi,
        signalCount: result.signalCount,
      },
      { status: 201 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
