import { NextRequest, NextResponse } from 'next/server';
import { handleApiError } from '@/lib/api-helpers';
import { sanitizeTicker } from '@/lib/data-dir';
import { readQuarterDocumentFile } from '@/lib/storage';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

interface RouteContext {
  params: Promise<{ ticker: string; filename: string }>;
}

export async function GET(
  _request: NextRequest,
  context: RouteContext
): Promise<NextResponse> {
  try {
    const { ticker: rawTicker, filename: rawFilename } = await context.params;
    const ticker = sanitizeTicker(decodeURIComponent(rawTicker));
    const filename = decodeURIComponent(rawFilename);

    const doc = await readQuarterDocumentFile(ticker, filename);
    if (!doc) {
      return NextResponse.json({ error: 'Fant ikke kvartalsdokument.' }, { status: 404 });
    }

    return new NextResponse(new Uint8Array(doc.bytes), {
      status: 200,
      headers: {
        'Content-Type': doc.contentType,
        'Content-Disposition': `inline; filename="${doc.filename}"`,
        'Cache-Control': 'private, max-age=3600',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
