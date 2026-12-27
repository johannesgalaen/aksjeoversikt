import { NextRequest, NextResponse } from 'next/server';
import { handleApiError } from '@/lib/api-helpers';
import { sanitizeTicker } from '@/lib/data-dir';
import { MAX_IMAGE_BYTES, saveCompanyAsset, ValidationError } from '@/lib/storage';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
]);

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
      throw new ValidationError('Mangler bildefil i feltet `file`.');
    }

    const mime = ('type' in file && typeof file.type === 'string' ? file.type : '').toLowerCase();
    if (mime && !ALLOWED_IMAGE_MIME_TYPES.has(mime)) {
      throw new ValidationError(
        `Ugyldig MIME-type "${mime}". Kun png, jpg, jpeg, webp og gif er tillatt.`
      );
    }

    const originalName =
      'name' in file && typeof file.name === 'string' && file.name.trim()
        ? file.name
        : mime === 'image/jpeg'
          ? 'pasted-image.jpg'
          : mime === 'image/webp'
            ? 'pasted-image.webp'
            : mime === 'image/gif'
              ? 'pasted-image.gif'
              : 'pasted-image.png';

    const arrayBuffer = await file.arrayBuffer();
    if (arrayBuffer.byteLength > MAX_IMAGE_BYTES) {
      throw new ValidationError('Bildefilen overskrider maksgrensen på 10 MB.');
    }

    const saved = await saveCompanyAsset({
      ticker,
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
