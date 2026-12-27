import { NextRequest, NextResponse } from 'next/server';
import { handleApiError } from '@/lib/api-helpers';
import { sanitizeTicker } from '@/lib/data-dir';
import { updateThesisInputSchema } from '@/lib/schemas';
import {
  formatThesisFileContent,
  mirrorThesisToBackupDir,
  NotFoundError,
  readCompany,
  readThesis,
  writeCompany,
  writeThesis,
} from '@/lib/storage';
import { assembleThesisMarkdown, splitThesisMarkdown } from '@/lib/thesis-markdown';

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

    let nextContent: string;
    if (parsed.content !== undefined) {
      nextContent = parsed.content;
    } else {
      const prevStructured = existing ? splitThesisMarkdown(existing) : null;
      nextContent = assembleThesisMarkdown({
        frontmatter: nextFrontmatter,
        titleHeading:
          parsed.titleHeading ??
          prevStructured?.titleHeading ??
          `# ${company.name} (${ticker})`,
        coreThesis: parsed.coreThesis ?? prevStructured?.coreThesis ?? '',
        killCriteria: parsed.killCriteria ?? prevStructured?.killCriteria ?? [],
        decisionLog: parsed.decisionLog ?? prevStructured?.decisionLog ?? [],
        organicBodyMarkdown:
          parsed.organicBodyMarkdown ?? prevStructured?.organicBodyMarkdown ?? '',
      });
    }

    const saved = await writeThesis(ticker, nextFrontmatter, nextContent);

    // Best-effort atomic mirror to THESIS_BACKUP_DIR (never fails primary save!)
    const { markdown: fullMarkdown } = formatThesisFileContent(
      ticker,
      saved.frontmatter,
      saved.content
    );
    const backupMirror = await mirrorThesisToBackupDir(ticker, company.name, fullMarkdown);

    // Keep company.yaml status aligned if status changed in thesis frontmatter
    if (nextFrontmatter.status !== company.status) {
      await writeCompany({
        ...company,
        status: nextFrontmatter.status,
      });
    }

    return NextResponse.json({ thesis: saved, backupMirror });
  } catch (err) {
    return handleApiError(err);
  }
}
