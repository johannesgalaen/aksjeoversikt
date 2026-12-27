import type { AiDiffLine, StructuredThesisParts, ThesisDocument, ThesisFrontmatter } from './types';

export interface RequiredThesisQuestion {
  id: 'business_model' | 'moat' | 'kpis' | 'capital_allocation' | 'risk';
  heading: string;
  shortLabel: string;
}

export interface RequiredThesisEvaluationItem {
  id: RequiredThesisQuestion['id'];
  heading: string;
  shortLabel: string;
  answered: boolean;
}

export interface RequiredThesisEvaluation {
  answeredCount: number;
  totalCount: number;
  items: RequiredThesisEvaluationItem[];
}

export const REQUIRED_THESIS_QUESTIONS: readonly RequiredThesisQuestion[] = [
  {
    id: 'business_model',
    heading: 'Hva tjener selskapet penger på?',
    shortLabel: 'Inntektsmodell',
  },
  {
    id: 'moat',
    heading: 'Hva er deres konkurransefortrinn?',
    shortLabel: 'Konkurransefortrinn',
  },
  {
    id: 'kpis',
    heading:
      'Hva er de 3 viktigste KPI-ene for dette selskapet som jeg bør følge fordi de har størst betydning for kursutviklingen?',
    shortLabel: '3 viktigste KPI-er',
  },
  {
    id: 'capital_allocation',
    heading: 'Er ledelsen god på kapitalallokering?',
    shortLabel: 'Kapitalallokering',
  },
  {
    id: 'risk',
    heading:
      'Hva er den største risikoen, og hvordan vurderer jeg sannsynligheten for dette?',
    shortLabel: 'Største risiko & R/R',
  },
] as const;

/**
 * Generates the standard Markdown template containing all 5 required Norwegian thesis questions.
 */
export function buildRequiredThesisQuestionsTemplate(): string {
  return [
    `## ${REQUIRED_THESIS_QUESTIONS[0].heading}`,
    '- ',
    '',
    `## ${REQUIRED_THESIS_QUESTIONS[1].heading}`,
    '- ',
    '',
    `## ${REQUIRED_THESIS_QUESTIONS[2].heading}`,
    '- 1. ',
    '- 2. ',
    '- 3. ',
    '',
    `## ${REQUIRED_THESIS_QUESTIONS[3].heading}`,
    '- ',
    '',
    `## ${REQUIRED_THESIS_QUESTIONS[4].heading}`,
    '> Risk/reward må være god.',
    '',
    '- ',
  ].join('\n');
}

function normalizeHeadingForMatch(heading: string): string {
  return heading.replace(/\s+/g, ' ').trim().toLowerCase();
}

function isPlaceholderThesisLine(rawLine: string): boolean {
  const trimmed = rawLine.trim();
  if (!trimmed) return true;
  // Empty markdown list markers or numbered empty placeholders: "-", "*", "- 1.", "2.", "3."
  if (/^[-*+]\s*$/.test(trimmed)) return true;
  if (/^(?:[-*+]\s*)?\d+[.)]?\s*$/.test(trimmed)) return true;
  // Explicit TODO / TBD placeholders
  if (/^(?:[-*+]\s*)?(?:\d+[.)]\s*)?(?:todo|tbd)\b[:.\-\s]*$/i.test(trimmed)) return true;
  // Standard risk/reward template blockquote prompt
  if (/^>\s*risk\/reward\s+må\s+være\s+god\.?$/i.test(trimmed)) return true;
  return false;
}

/**
 * Evaluates whether each of the 5 required thesis questions is present as an `##` section
 * and contains genuine answered content (excluding empty bullets, `- 1.`/`- 2.`/`- 3.`,
 * `TODO`, and the placeholder quote `> Risk/reward må være god.`).
 */
export function evaluateRequiredThesisQuestions(markdown: string): RequiredThesisEvaluation {
  const sectionsByHeading = new Map<string, string[]>();
  let currentKey: string | null = null;

  for (const line of markdown.split(/\r?\n/)) {
    const h2 = line.match(/^##\s+(.+)$/);
    if (h2) {
      currentKey = normalizeHeadingForMatch(h2[1]);
      if (!sectionsByHeading.has(currentKey)) {
        sectionsByHeading.set(currentKey, []);
      }
      continue;
    }
    if (currentKey !== null) {
      sectionsByHeading.get(currentKey)?.push(line);
    }
  }

  const items: RequiredThesisEvaluationItem[] = REQUIRED_THESIS_QUESTIONS.map((q) => {
    const bodyLines = sectionsByHeading.get(normalizeHeadingForMatch(q.heading));
    const answered =
      bodyLines !== undefined && bodyLines.some((line) => !isPlaceholderThesisLine(line));
    return {
      id: q.id,
      heading: q.heading,
      shortLabel: q.shortLabel,
      answered,
    };
  });

  const answeredCount = items.filter((item) => item.answered).length;
  return {
    answeredCount,
    totalCount: REQUIRED_THESIS_QUESTIONS.length,
    items,
  };
}

function isKillCriteriaHeading(heading: string): boolean {
  const lower = heading.trim().toLowerCase();
  return lower.includes('salgsregler') || lower.includes('kill criteria');
}

function isDecisionLogHeading(heading: string): boolean {
  const lower = heading.trim().toLowerCase();
  return lower.includes('beslutningslogg');
}

/**
 * Losslessly splits a `thesis.md` document into:
 * - fixed disciplined fields (`frontmatter`, `titleHeading`, `coreThesis`, `killCriteria`, `decisionLog`)
 * - free organic body markdown (`organicBodyMarkdown`) preserving ALL headings, tables,
 *   callouts, `./assets/...` images, and custom/extra sections (`## Nyhetsnotater`, etc.).
 */
export function splitThesisMarkdown(doc: ThesisDocument): StructuredThesisParts {
  const lines = doc.content.split(/\r?\n/);

  let titleHeading = `# ${doc.frontmatter.ticker}`;
  let coreThesis = '';
  const killCriteria: string[] = [];
  const decisionLog: string[] = [];
  const organicChunks: string[] = [];

  type Mode = 'preamble' | 'organic' | 'kill' | 'decision';
  let mode: Mode = 'preamble';
  let seenTitle = false;
  let seenCoreThesis = false;
  let capturingCoreThesis = false;
  const coreLines: string[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];

    // Top-level H1 heading before first H2
    if (mode === 'preamble' && !seenTitle && /^#\s+/.test(line.trim())) {
      titleHeading = line.trim();
      seenTitle = true;
      continue;
    }

    // Core thesis line (`**Kjernetese:** ...`)
    if (mode === 'preamble' && !seenCoreThesis) {
      const coreMatch = line.match(/^\*\*Kjernetese:\*\*\s*(.*)$/i);
      if (coreMatch) {
        seenCoreThesis = true;
        capturingCoreThesis = true;
        if (coreMatch[1].trim()) {
          coreLines.push(coreMatch[1].trim());
        }
        continue;
      }
    }

    if (capturingCoreThesis) {
      if (line.trim() === '' || /^##\s+/.test(line)) {
        capturingCoreThesis = false;
        if (line.trim() === '') {
          continue;
        }
      } else {
        coreLines.push(line.trim());
        continue;
      }
    }

    // Detect H2 section transitions
    const h2Match = line.match(/^##\s+(.+)$/);
    if (h2Match) {
      const headingText = h2Match[1].trim();
      if (isKillCriteriaHeading(headingText)) {
        mode = 'kill';
        continue;
      }
      if (isDecisionLogHeading(headingText)) {
        mode = 'decision';
        continue;
      }
      mode = 'organic';
      organicChunks.push(line);
      continue;
    }

    if (mode === 'kill') {
      const trimmed = line.trim();
      if (trimmed.startsWith('-')) {
        const cleaned = trimmed.replace(/^-\s*/, '').trim();
        if (cleaned) killCriteria.push(cleaned);
      } else if (trimmed.length > 0) {
        killCriteria.push(trimmed);
      }
      continue;
    }

    if (mode === 'decision') {
      const trimmed = line.trim();
      if (trimmed.startsWith('-')) {
        decisionLog.push(trimmed);
      } else if (trimmed.length > 0) {
        decisionLog.push(`- ${trimmed}`);
      }
      continue;
    }

    // Preamble extra content (e.g. a callout or image before the first H2) goes to organic body
    if (mode === 'preamble') {
      if (line.trim().length > 0 || organicChunks.length > 0) {
        organicChunks.push(line);
      }
      continue;
    }

    // mode === 'organic': keep verbatim (tables, images, blockquotes, lists, subheadings, etc.)
    organicChunks.push(line);
  }

  coreThesis = coreLines.join('\n').trim();
  const organicBodyMarkdown = organicChunks.join('\n').trim();

  return {
    frontmatter: doc.frontmatter,
    titleHeading,
    coreThesis,
    killCriteria,
    decisionLog,
    organicBodyMarkdown,
  };
}

/**
 * Losslessly reassembles structured thesis parts + organic Tiptap Markdown back into a
 * clean, human-readable `thesis.md` body (without YAML frontmatter).
 */
export function assembleThesisMarkdown(parts: {
  frontmatter: ThesisFrontmatter;
  titleHeading?: string;
  coreThesis: string;
  killCriteria: string[];
  decisionLog: string[];
  organicBodyMarkdown: string;
}): string {
  const sections: string[] = [];

  const title = (parts.titleHeading?.trim() || `# ${parts.frontmatter.ticker}`).startsWith('#')
    ? (parts.titleHeading?.trim() || `# ${parts.frontmatter.ticker}`)
    : `# ${parts.titleHeading?.trim()}`;
  sections.push(title);

  sections.push(`**Kjernetese:** ${parts.coreThesis.trim()}`);

  const cleanOrganic = restoreRelativeThesisAssetUrls(
    parts.organicBodyMarkdown.trim(),
    parts.frontmatter.ticker
  );
  if (cleanOrganic.length > 0) {
    sections.push(cleanOrganic);
  }

  const killLines =
    parts.killCriteria.filter((k) => k.trim().length > 0).length > 0
      ? parts.killCriteria
          .filter((k) => k.trim().length > 0)
          .map((k) => (k.trim().startsWith('-') ? k.trim() : `- ${k.trim()}`))
      : ['- '];
  sections.push(`## Salgsregler (Kill criteria)\n${killLines.join('\n')}`);

  const logLines =
    parts.decisionLog.filter((l) => l.trim().length > 0).length > 0
      ? parts.decisionLog
          .filter((l) => l.trim().length > 0)
          .map((l) => (l.trim().startsWith('-') ? l.trim() : `- ${l.trim()}`))
      : [];
  if (logLines.length > 0) {
    sections.push(`## Beslutningslogg\n${logLines.join('\n')}`);
  } else {
    sections.push('## Beslutningslogg');
  }

  return `${sections.join('\n\n').trim()}\n`;
}

/**
 * Rewrites relative `./assets/<file>` image paths in Markdown to browser-loadable API URLs
 * `/api/companies/<TICKER>/assets/<file>`.
 */
export function resolveThesisAssetUrls(markdown: string, ticker: string): string {
  const encodedTicker = encodeURIComponent(ticker.trim().toUpperCase());
  return markdown.replace(
    /(!\[[^\]]*\]\()(?:\.\/)?assets\/([A-Za-z0-9._-]+)(\))/g,
    `$1/api/companies/${encodedTicker}/assets/$2$3`
  );
}

/**
 * Restores API image URLs `/api/companies/<TICKER>/assets/<file>` back to clean relative
 * Markdown `./assets/<file>` before persisting `thesis.md` to disk.
 */
export function restoreRelativeThesisAssetUrls(markdown: string, ticker: string): string {
  const upperTicker = ticker.trim().toUpperCase();
  const encodedTicker = encodeURIComponent(upperTicker);
  const escapedRaw = upperTicker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const escapedEncoded = encodedTicker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(
    `(!\\[[^\\]]*\\]\\()(?:/api/companies/(?:${escapedEncoded}|${escapedRaw})/assets/)([A-Za-z0-9._-]+)(\\))`,
    'gi'
  );
  return markdown.replace(regex, '$1./assets/$2$3');
}

/**
 * Computes a readable line-by-line diff (LCS-based) for AI merge previews.
 */
export function computeSimpleLineDiff(before: string, after: string): AiDiffLine[] {
  const a = before.split(/\r?\n/);
  const b = after.split(/\r?\n/);
  const m = a.length;
  const n = b.length;

  // Guard against extreme sizes
  if (m * n > 250_000) {
    return [
      ...a.map((text): AiDiffLine => ({ type: 'removed', text })),
      ...b.map((text): AiDiffLine => ({ type: 'added', text })),
    ];
  }

  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      if (a[i] === b[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }

  const diff: AiDiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      diff.push({ type: 'unchanged', text: a[i] });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      diff.push({ type: 'removed', text: a[i] });
      i += 1;
    } else {
      diff.push({ type: 'added', text: b[j] });
      j += 1;
    }
  }
  while (i < m) {
    diff.push({ type: 'removed', text: a[i] });
    i += 1;
  }
  while (j < n) {
    diff.push({ type: 'added', text: b[j] });
    j += 1;
  }

  return diff;
}
