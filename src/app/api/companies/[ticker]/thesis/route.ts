import { NextRequest, NextResponse } from 'next/server';
import { handleApiError } from '@/lib/api-helpers';
import { sanitizeTicker } from '@/lib/data-dir';
import { updateThesisInputSchema } from '@/lib/schemas';
import {
  NotFoundError,
  readCompany,
  readThesis,
  writeCompany,
  writeThesis,
} from '@/lib/storage';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

interface RouteContext {
  params: Promise<{ ticker: string }>;
}

export async function PUT(
  request: NextRequest,
  context: RouteContext
): Promise<NextResponse> {
  try {
    const { ticker: rawTicker } = await context.params;
    const ticker = sanitizeTicker(decodeURIComponent(rawTicker));

    const company = await readCompany(ticker);
    if (!company) {
      throw new NotFoundError(`Fant ikke selskap med ticker "${ticker}".`);
    }

    const body: unknown = await request.json();
    const parsed = updateThesisInputSchema.parse(body);

    const existing = await readThesis(ticker);
    const todayIso = new Date().toISOString().slice(0, 10);

    const nextFrontmatter = {
      ticker,
      status: parsed.frontmatter?.status ?? existing?.frontmatter.status ?? company.status,
      conviction: parsed.frontmatter?.conviction ?? existing?.frontmatter.conviction ?? 'Middels',
      target_weight_pct:
        parsed.frontmatter?.target_weight_pct ?? existing?.frontmatter.target_weight_pct ?? 0,
      last_updated: parsed.frontmatter?.last_updated ?? todayIso,
    };

    const saved = await writeThesis(ticker, nextFrontmatter, parsed.content);

    // Keep company.yaml status aligned if status changed in thesis frontmatter
    if (nextFrontmatter.status !== company.status) {
      await writeCompany({
        ...company,
        status: nextFrontmatter.status,
      });
    }

    return NextResponse.json({ thesis: saved });
  } catch (err) {
    return handleApiError(err);
  }
}
