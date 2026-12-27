import fs from 'node:fs/promises';
import path from 'node:path';
import matter from 'gray-matter';
import { assertSafeSubpath, resolveDataDir } from './data-dir';
import { getCompanyNews, isNewsItemRelevantToCompany } from './market-data';
import { readAllCompanies } from './storage';
import type { BriefDocument, CompanyConfig, DividendChangeEvent, NewsItem } from './types';

export interface IsoWeekInfo {
  year: number;
  week: number;
  weekKey: string; // e.g. 2026-W52
  filename: string; // e.g. 2026-W52.md
}

/**
 * Computes ISO 8601 week year, week number, key (`YYYY-Www`), and filename (`YYYY-Www.md`) in UTC.
 */
export function getIsoWeekInfo(date: Date = new Date()): IsoWeekInfo {
  const utc = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())
  );
  const dayNum = utc.getUTCDay() || 7; // Mon=1 .. Sun=7
  utc.setUTCDate(utc.getUTCDate() + 4 - dayNum); // Nearest Thursday decides ISO week year
  const year = utc.getUTCFullYear();
  const yearStart = Date.UTC(year, 0, 1);
  const week = Math.ceil(((utc.getTime() - yearStart) / 86_400_000 + 1) / 7);
  const weekStr = String(week).padStart(2, '0');
  const weekKey = `${year}-W${weekStr}`;
  return {
    year,
    week,
    weekKey,
    filename: `${weekKey}.md`,
  };
}

// Hard anti-slop blocklist (#26): filters out clickbait, listicles, retiree stories, and price-target chatter
const ANTI_SLOP_PATTERNS: RegExp[] = [
  /\b\d+\s+(?:top\s+|best\s+|cheap\s+|dividend\s+|growth\s+|ai\s+|high(?:est)?-?yielding\s+)?stocks\s+to\s+(?:buy|own|watch|avoid|sell|hold)\b/i,
  /\bshould\s+you\s+(?:buy|sell|invest\s+in)\b/i,
  /\bis\s+.{1,45}\s+a\s+(?:buy|sell|hold)\b/i,
  /\bwhy\b.{0,50}\bstock\s+is\s+(?:moving|up|down|falling|rising|surging|dropping|soaring|sliding)\b/i,
  /\bprice\s+target\b/i,
  /\bwall\s+street\s+analysts?\b/i,
  /\bmotley\s+fool\b/i,
  /\bzacks\b/i,
  /\bjim\s+cramer\b/i,
  /\binsider\s+monkey\b/i,
  /\b24\/7\s+wall\s+st\b/i,
  /\btop\s+picks?\b/i,
  /\bmy\s+top\s+(?:buy|pick|stock)\b/i,
  /\bbetter\s+buy\b/i,
  /\bi\s+can\s+only\s+pick\s+one\b/i,
  /\bhere'?s\s+mine\b/i,
  /\bmeet\s+\d+\s+of\s+the\b/i,
  /\bstock(?:s)?\s+i'?d\s+(?:hold|buy|own)\b/i,
  /\bhere'?s\s+how\s+much\b/i,
  /\byou\s+would\s+need\s+to\s+collect\b/i,
  /\b\d+-year-old\s+with\b/i,
  /\bcollects?\s+\$[\d,]+\s+a\s+month\b/i,
  /\bretiree\b|\bretirement\s+portfolio\b/i,
  /\bdividend\s+(?:kings?|aristocrats?|champions?|stocks?\s+to\s+buy)\b/i,
  /\bmillionaire(?:-maker)?\b/i,
  /\bbillionaires?\s+are\s+buying\b/i,
  /\bif\s+you\s+invested\b/i,
  /\bis\s+it\s+too\s+late\s+to\s+buy\b/i,
  /\bfor\s+the\s+next\s+\d+\s+years\b/i,
  /\bto\s+buy\s+(?:before|in|for|right\s+now)\s+20\d{2}\b/i,
  /\bstock\s+forecast\b/i,
  /\bprediction:\b/i,
  /\bmarket\s+chatter\b/i,
  /\bseeking\s+alpha\s+editors\b/i,
  /^[^:]{2,55}\bor\b[^:]{2,55}:/i,
];

const FUNDAMENTAL_SIGNAL_PATTERNS: RegExp[] = [
  /\b(q[1-4]\s+(?:20\d{2}|results?|earnings|report)|kvartalsrapport|kvartalstall|quarterly\s+(?:results?|earnings|report)|årsrapport|annual\s+report)\b/i,
  /\b(guidance|guiding|outlook\s+(?:raised|cut|updated|reaffirmed)|profit\s+warning|resultatvarsel)\b/i,
  /\b(acquisition|oppkjøp|merger|fusjon|m&a|divestiture|salg\s+av\s+virksomhet)\b/i,
  /\b(buyback|tilbakekjøp|share\s+repurchase|dividend\s+(?:increase|hike|cut|declared|announced|proposal|raised|trimmed)|(?:raises?|increases?|cuts?|declares?)\s+(?:quarterly\s+|annual\s+)?dividend|utbytteforslag|kapitaldistribusjon)\b/i,
  /\b(primærinnsider|innsidehandel|pdmr|mandatory\s+notification|flagging|form\s*4|sec\s+filing)\b/i,
  /\b(ceo|cfo|chair|styreleder|konsernsjef|finansdirektør)\s+(?:resigns?|steps\s+down|appointed|named|buys?|sells?|purchases?)\b/i,
  /\b(fda|ema)\s+(?:approval|approves?|rejects?|clears?)|\b(antitrust|konkurransetilsynet|doj|ftc|eu\s+commission)\b/i,
  /\b(contract\s+(?:awarded|win|signed)|kontraktstildeling|ordreinngang|order\s+intake)\b/i,
  /\b(capital\s+markets\s+day|kapitalmarkedsdag)\b/i,
];

function isSlopArticle(item: NewsItem): boolean {
  // Run anti-slop filter on title FIRST, plus combined title+summary+source
  if (ANTI_SLOP_PATTERNS.some((re) => re.test(item.title))) {
    return true;
  }
  const combined = `${item.title} ${item.summary} ${item.source}`;
  return ANTI_SLOP_PATTERNS.some((re) => re.test(combined));
}

function isOfficialFilingSource(item: NewsItem): boolean {
  const src = item.source.toLowerCase();
  return src.includes('newsweb') || src.includes('oslo børs') || src.includes('sec');
}

function scoreSignal(item: NewsItem): number {
  let score = 0;
  if (item.category === 'regulatory' && isOfficialFilingSource(item)) score += 100;
  if (item.category === 'insider') score += 95;
  const text = `${item.title} ${item.summary}`;
  for (const re of FUNDAMENTAL_SIGNAL_PATTERNS) {
    if (re.test(text)) score += 25;
  }
  if (item.companyStatus === 'portfolio' && score > 0) score += 10;
  return score;
}

/**
 * Hard anti-slop + company-relevance filter (#26 & v1.5):
 * 1. Runs anti-slop title/content filter FIRST on every item.
 * 2. When `companies` is supplied, verifies the article actually mentions the company it is tagged under
 *    (dropping off-topic peer-ticker articles like HIMS under NOVO-B.CO).
 * 3. Keeps ONLY verified filings, insider trades, and genuine corporate-action/earnings news.
 */
export function filterHighSignalNews(
  items: NewsItem[],
  companies?: Array<Pick<CompanyConfig, 'ticker' | 'name' | 'newsweb_issuer'>>
): NewsItem[] {
  const companyByTicker = companies
    ? new Map(companies.map((c) => [c.ticker.toUpperCase(), c]))
    : null;
  const kept: Array<{ item: NewsItem; score: number }> = [];

  for (const item of items) {
    // Skip placeholder offline fallback cards
    if (item.id.startsWith('offline-ir-')) continue;

    // 1. Always run hard anti-slop filter FIRST (even if upstream mis-categorized!)
    if (isSlopArticle(item)) continue;

    // 2. Enforce company relevance when company metadata is available (or fallback to item.ticker/companyName)
    const targetCompany = companyByTicker?.get(item.ticker.toUpperCase()) ?? {
      ticker: item.ticker,
      name: item.companyName,
    };
    if (!isNewsItemRelevantToCompany(item, targetCompany)) continue;

    // 3. Keep official exchange filings, verified insider filings, or strong corporate-action news
    const score = scoreSignal(item);
    if (
      (item.category === 'regulatory' && isOfficialFilingSource(item)) ||
      item.category === 'insider' ||
      score >= 25
    ) {
      kept.push({ item, score });
    }
  }

  kept.sort(
    (a, b) =>
      b.score - a.score || b.item.publishedAt.localeCompare(a.item.publishedAt)
  );
  return kept.map((entry) => entry.item);
}

interface GeminiResponsePayload {
  candidates?: Array<{
    content?: {
      parts?: Array<{ text?: string }>;
    };
  }>;
}

async function generateMarkdownWithGemini(params: {
  weekInfo: IsoWeekInfo;
  todayIso: string;
  companies: CompanyConfig[];
  signalNews: NewsItem[];
  dividendChanges: DividendChangeEvent[];
  upcomingEarnings: Array<{ ticker: string; name: string; date: string }>;
}): Promise<string | null> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;

  const model = process.env.GEMINI_MODEL?.trim() || 'gemini-2.5-flash';
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const systemPrompt = [
    'Du er en disiplinert, langsiktig norsk fundamental-analytiker som skriver en ukentlig høysignal-brief for eieren av en aksjeportefølje.',
    'Regler:',
    '- Skriv konsist og nøkternt på norsk i ren Markdown (IKKE inkluder YAML frontmatter).',
    '- Null støy, null kursmål-skravling, null klikkagn, null emojier.',
    '- Fokuser utelukkende på børsmeldinger, innsidehandler, kvartalstall, guiding, M&A, kapitalallokering (utbytte/tilbakekjøp), regulatoriske vedtak og kommende rapporter.',
    '- Bruk strukturen: `# Ukentlig porteføljebrief – <UKE>`, `## Hovedsignaler`, `## Selskap for selskap`, `## Utbytte & kapitalallokering`, `## Kommende rapporter (30 dager)`.',
    '- Hvis det er få eller ingen vesentlige nyheter denne uken, si det rett ut uten å fylle ut med tomprat.',
  ].join('\n');

  const payloadSummary = {
    week: params.weekInfo.weekKey,
    date: params.todayIso,
    trackedCompanies: params.companies.map((c) => ({
      ticker: c.ticker,
      name: c.name,
      status: c.status,
      sector: c.sector,
    })),
    highSignalNewsLast7Days: params.signalNews.slice(0, 30).map((n) => ({
      ticker: n.ticker,
      company: n.companyName,
      category: n.category,
      source: n.source,
      date: n.publishedAt.slice(0, 10),
      title: n.title,
      summary: n.summary,
    })),
    recentDividendChanges: params.dividendChanges.slice(0, 10).map((d) => ({
      ticker: d.ticker,
      date: d.date,
      type: d.changeType,
      summary: d.summary,
    })),
    upcomingEarnings30d: params.upcomingEarnings,
  };

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: `${systemPrompt}\n\nHer er strukturert rådata for uke ${params.weekInfo.weekKey}:\n${JSON.stringify(payloadSummary, null, 2)}`,
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0.25,
        },
      }),
      signal: AbortSignal.timeout(20_000),
    });

    if (!response.ok) return null;
    const json = (await response.json()) as GeminiResponsePayload;
    const text = json.candidates?.[0]?.content?.parts?.[0]?.text?.trim() ?? '';
    return text.length > 40 ? text : null;
  } catch {
    return null;
  }
}

function buildKeylessDeterministicBrief(params: {
  weekInfo: IsoWeekInfo;
  todayIso: string;
  signalNews: NewsItem[];
  dividendChanges: DividendChangeEvent[];
  upcomingEarnings: Array<{ ticker: string; name: string; date: string }>;
}): string {
  const lines: string[] = [];
  lines.push(`# Ukentlig porteføljebrief – ${params.weekInfo.weekKey}`);
  lines.push('');
  lines.push(
    `Oppsummering av filtrerte høysignal-hendelser siste 7 dager per ${params.todayIso}. Støy, kursmål og listikkel-artikler er filtrert bort.`
  );
  lines.push('');

  lines.push('## Hovedsignaler');
  if (params.signalNews.length === 0) {
    lines.push(
      '- Ingen bekreftede børsmeldinger, innsidehandler eller kvartalsnyheter siste 7 dager.'
    );
  } else {
    for (const item of params.signalNews.slice(0, 8)) {
      const tag =
        item.category === 'regulatory' && isOfficialFilingSource(item)
          ? 'Børsmelding'
          : item.category === 'insider'
            ? 'Innside'
            : 'Fundamental';
      const titlePart = item.url ? `[${item.title}](${item.url})` : item.title;
      lines.push(
        `- **${item.ticker}** (${tag}, ${item.publishedAt.slice(0, 10)}): ${titlePart}`
      );
    }
  }
  lines.push('');

  if (params.signalNews.length > 0) {
    lines.push('## Selskap for selskap');
    const byTicker = new Map<string, NewsItem[]>();
    for (const item of params.signalNews.slice(0, 25)) {
      const list = byTicker.get(item.ticker) ?? [];
      list.push(item);
      byTicker.set(item.ticker, list);
    }
    for (const [ticker, items] of byTicker.entries()) {
      lines.push(`### ${ticker} – ${items[0].companyName}`);
      for (const n of items.slice(0, 4)) {
        const titlePart = n.url ? `[${n.title}](${n.url})` : n.title;
        lines.push(`- **${n.publishedAt.slice(0, 10)}** (${n.source}): ${titlePart}`);
        if (n.summary) {
          lines.push(`  ${n.summary}`);
        }
      }
      lines.push('');
    }
  }

  lines.push('## Utbytte & kapitalallokering');
  if (params.dividendChanges.length === 0) {
    lines.push('- Ingen nylige utbytteendringer eller ekstraordinære utbetalinger å rapportere.');
  } else {
    for (const ch of params.dividendChanges.slice(0, 8)) {
      lines.push(`- **${ch.ticker}** (${ch.date}): ${ch.summary}`);
    }
  }
  lines.push('');

  lines.push('## Kommende rapporter (30 dager)');
  if (params.upcomingEarnings.length === 0) {
    lines.push('- Ingen planlagte kvartalsrapporter de neste 30 dagene.');
  } else {
    for (const e of params.upcomingEarnings) {
      lines.push(`- **${e.date}** – **${e.ticker}** (${e.name})`);
    }
  }

  return `${lines.join('\n').trimEnd()}\n`;
}

async function writeBriefAtomic(filePath: string, content: string): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmpPath, content, 'utf8');
  await fs.rename(tmpPath, filePath);
}

/**
 * Generates and atomically saves a weekly high-signal brief to `<data-dir>/briefs/YYYY-Www.md` (#26).
 * Uses Gemini (`gemini-2.5-flash`) when `GEMINI_API_KEY` is configured; otherwise writes a clean
 * keyless regulatory/insider/earnings digest.
 */
export async function generateWeeklyAiBrief(
  dir?: string,
  options: {
    referenceDate?: Date;
    newsOverride?: NewsItem[];
    dividendChangesOverride?: DividendChangeEvent[];
  } = {}
): Promise<{
  brief: BriefDocument;
  filename: string;
  filePath: string;
  usedAi: boolean;
  signalCount: number;
}> {
  const baseDir = dir ? path.resolve(dir) : resolveDataDir().dir;
  const refDate = options.referenceDate ?? new Date();
  const todayIso = refDate.toISOString().slice(0, 10);
  const weekInfo = getIsoWeekInfo(refDate);

  const allCompanies = await readAllCompanies(baseDir);
  const trackedCompanies = allCompanies.filter((c) => c.asset_type !== 'index_fund');

  // 1. Collect & filter last 7 days high-signal news
  const sevenDaysAgo = new Date(refDate.getTime() - 7 * 86_400_000).toISOString();
  let rawNews: NewsItem[];
  if (options.newsOverride) {
    rawNews = options.newsOverride;
  } else {
    const feed = await getCompanyNews(trackedCompanies);
    rawNews = feed.items;
  }

  const recentNews = rawNews.filter((item) => item.publishedAt >= sevenDaysAgo);
  const signalNews = filterHighSignalNews(recentNews, trackedCompanies);

  // 2. Upcoming earnings within 30 days
  const thirtyDaysLater = new Date(refDate.getTime() + 30 * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const upcomingEarnings = trackedCompanies
    .filter(
      (c) =>
        Boolean(c.next_earnings_date) &&
        c.next_earnings_date! >= todayIso &&
        c.next_earnings_date! <= thirtyDaysLater
    )
    .map((c) => ({
      ticker: c.ticker,
      name: c.name,
      date: c.next_earnings_date!,
    }))
    .sort((a, b) => a.date.localeCompare(b.date));

  // 3. Recent dividend changes (optional override or empty fallback)
  const dividendChanges: DividendChangeEvent[] = options.dividendChangesOverride ?? [];

  // 4. Generate Markdown body (Gemini when key present, clean keyless fallback otherwise)
  const geminiMarkdown = await generateMarkdownWithGemini({
    weekInfo,
    todayIso,
    companies: trackedCompanies,
    signalNews,
    dividendChanges,
    upcomingEarnings,
  });

  const usedAi = geminiMarkdown !== null;
  const body =
    geminiMarkdown ??
    buildKeylessDeterministicBrief({
      weekInfo,
      todayIso,
      signalNews,
      dividendChanges,
      upcomingEarnings,
    });

  const tickers = Array.from(
    new Set([
      ...signalNews.map((n) => n.ticker),
      ...dividendChanges.map((d) => d.ticker),
      ...upcomingEarnings.map((e) => e.ticker),
    ])
  ).sort((a, b) => a.localeCompare(b));

  const frontmatter = {
    date: todayIso,
    title: `Ukentlig porteføljebrief – ${weekInfo.weekKey}`,
    author: usedAi ? 'Gemini AI-brief' : 'Aksjeoversikt (nøkkelfri brief)',
    tickers,
  };

  const fullFileContent = matter.stringify(body.trimEnd() + '\n', frontmatter);
  const filePath = assertSafeSubpath(baseDir, 'briefs', weekInfo.filename);
  await writeBriefAtomic(filePath, fullFileContent);

  const brief: BriefDocument = {
    slug: weekInfo.weekKey,
    filename: weekInfo.filename,
    frontmatter,
    content: body.trim(),
  };

  return {
    brief,
    filename: weekInfo.filename,
    filePath,
    usedAi,
    signalCount: signalNews.length,
  };
}
