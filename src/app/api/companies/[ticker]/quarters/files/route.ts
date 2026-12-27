import { NextRequest, NextResponse } from 'next/server';
import { handleApiError } from '@/lib/api-helpers';
import { sanitizePeriod, sanitizeTicker } from '@/lib/data-dir';
import { quarterDocumentTypeSchema } from '@/lib/schemas';
import {
  MAX_QUARTER_FILE_BYTES,
  saveQuarterDocumentFile,
  ValidationError,
} from '@/lib/storage';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

interface RouteContext {
  params: Promise<{ ticker: string }>;
}

export async function POST(
  request: NextRequest,
  context: RouteContext
): Promise<NextResponse> {
  try {
    const { ticker: rawTicker } = await context.params;
    const ticker = sanitizeTicker(decodeURIComponent(rawTicker));

    const formData = await request.formData();
    const file = formData.get('file');
    if (!file || typeof file !== 'object' || !('arrayBuffer' in file)) {
      throw new ValidationError('Mangler dokumentfil i feltet `file`.');
    }

    const rawPeriod = formData.get('period');
    if (typeof rawPeriod !== 'string' || !rawPeriod.trim()) {
      throw new ValidationError('Feltet `period` (f.eks. 2026-Q3) er påkrevd.');
    }
    const period = sanitizePeriod(rawPeriod);

    const rawType = formData.get('type');
    const docType = quarterDocumentTypeSchema.parse(
      typeof rawType === 'string' && rawType.trim() ? rawType.trim() : 'report'
    );

    const rawLabel = formData.get('label');
    const label = typeof rawLabel === 'string' && rawLabel.trim() ? rawLabel.trim() : undefined;

    const rawSourceUrl = formData.get('source_url');
    const sourceUrl =
      typeof rawSourceUrl === 'string' && rawSourceUrl.trim() ? rawSourceUrl.trim() : undefined;

    const originalName =
      'name' in file && typeof file.name === 'string' && file.name.trim()
        ? file.name
        : `${period}-${docType}.pdf`;

    const arrayBuffer = await file.arrayBuffer();
    if (arrayBuffer.byteLength > MAX_QUARTER_FILE_BYTES) {
      throw new ValidationError('Dokumentfilen overskrider maksgrensen på 25 MB.');
    }

    const saved = await saveQuarterDocumentFile({
      ticker,
      period,
      type: docType,
      label,
      sourceUrl,
      originalName,
      bytes: Buffer.from(arrayBuffer),
    });

    return NextResponse.json(
      {
        ok: true,
        ...saved,
      },
      { status: 201 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
