import { NextRequest, NextResponse } from 'next/server';
import { handleApiError } from '@/lib/api-helpers';
import { saveNewsNoteInputSchema } from '@/lib/schemas';
import { saveNewsNote } from '@/lib/storage';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const body: unknown = await request.json();
    const parsed = saveNewsNoteInputSchema.parse(body);
    const result = await saveNewsNote(parsed);
    return NextResponse.json({
      ok: true,
      ticker: parsed.ticker,
      appendedLine: result.appendedLine,
      thesis: result.thesis,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
