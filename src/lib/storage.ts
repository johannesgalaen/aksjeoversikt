import fs from 'node:fs/promises';
import path from 'node:path';
import matter from 'gray-matter';
import { dump as yamlDump, load as yamlLoad } from 'js-yaml';
import {
  assertSafeSubpath,
  resolveDataDir,
  sanitizeFilename,
  sanitizePeriod,
  sanitizeTicker,
} from './data-dir';
import {
  accountsFileSchema,
  addCompanyInputSchema,
  briefFrontmatterSchema,
  companyConfigSchema,
  companyQuartersFileSchema,
  newTransactionInputSchema,
  quarterNoteFrontmatterSchema,
  saveNewsNoteInputSchema,
  thesisFrontmatterSchema,
  transactionSchema,
  upsertQuarterInputSchema,
  valuationConfigSchema,
} from './schemas';
import type {
  Account,
  AddCompanyInput,
  BriefDocument,
  CompanyBundle,
  CompanyConfig,
  CompanyQuartersFile,
  DecisionLogEntry,
  NewTransactionInput,
  QuarterMetricEntry,
  QuarterNote,
  SaveNewsNoteInput,
  ThesisDocument,
  ThesisFrontmatter,
  ThesisSections,
  Transaction,
  TransactionType,
  UpsertQuarterInput,
  ValuationConfig,
} from './types';

export class ConflictError extends Error {
  readonly statusCode = 409;
  constructor(message: string) {
    super(message);
    this.name = 'ConflictError';
  }
}

export class NotFoundError extends Error {
  readonly statusCode = 404;
  constructor(message: string) {
    super(message);
    this.name = 'NotFoundError';
  }
}

const CSV_HEADER = 'date,account_id,ticker,type,shares,price,currency,fx_rate,fee,note';

function getActiveDir(dir?: string): string {
  return dir ? path.resolve(dir) : resolveDataDir().dir;
}

/**
 * Recursively converts Date objects produced by js-yaml / gray-matter back to YYYY-MM-DD strings.
 */
function normalizeYamlDates(value: unknown): unknown {
  if (value instanceof Date) {
    return value.toISOString().slice(0, 10);
  }
  if (Array.isArray(value)) {
    return value.map((item) => normalizeYamlDates(item));
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value)) {
      out[key] = normalizeYamlDates(val);
    }
    return out;
  }
  return value;
}

/**
 * Writes content atomically via temp file + rename to prevent file corruption.
 */
export async function writeFileAtomic(filePath: string, content: string): Promise<void> {
  const parent = path.dirname(filePath);
  await fs.mkdir(parent, { recursive: true });
  const uniqueSuffix = `${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
  const tmpPath = `${filePath}.${uniqueSuffix}.tmp`;
  await fs.writeFile(tmpPath, content, 'utf8');
  await fs.rename(tmpPath, filePath);
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

function dumpYaml(data: unknown): string {
  return yamlDump(data, {
    indent: 2,
    lineWidth: 120,
    noRefs: true,
    forceQuotes: false,
  });
}

// ============================================================================
// CSV Helpers (RFC-4180 compliant, ignores # comment lines)
// ============================================================================

export function parseCsvLine(line: string, delimiter = ','): string[] {
  const fields: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < line.length && line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      fields.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  fields.push(current);
  return fields;
}

function escapeCsvField(value: string | number): string {
  const str = String(value);
  if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function formatNumberCsv(num: number, maxDecimals: number): string {
  if (Number.isInteger(num)) {
    return String(num);
  }
  return Number(num.toFixed(maxDecimals)).toString();
}

export function computeTransactionFingerprint(tx: {
  date: string;
  account_id: string;
  ticker: string;
  type: TransactionType;
  shares: number;
  price: number;
  currency: string;
  fee: number;
}): string {
  return [
    tx.date.trim(),
    tx.account_id.trim().toLowerCase(),
    tx.ticker.trim().toUpperCase(),
    tx.type,
    tx.shares.toFixed(6),
    tx.price.toFixed(4),
    tx.currency.trim().toUpperCase(),
    tx.fee.toFixed(2),
  ].join('|');
}

function serializeTransactionRow(tx: Omit<Transaction, 'id'>): string {
  return [
    escapeCsvField(tx.date),
    escapeCsvField(tx.account_id),
    escapeCsvField(tx.ticker),
    escapeCsvField(tx.type),
    formatNumberCsv(tx.shares, 6),
    tx.price.toFixed(2),
    escapeCsvField(tx.currency),
    tx.fx_rate.toFixed(4),
    formatNumberCsv(tx.fee, 2),
    escapeCsvField(tx.note),
  ].join(',');
}

// ============================================================================
// Accounts
// ============================================================================

export async function readAccounts(dir?: string): Promise<Account[]> {
  const baseDir = getActiveDir(dir);
  const filePath = assertSafeSubpath(baseDir, 'accounts.yaml');
  if (!(await fileExists(filePath))) {
    return [];
  }
  const raw = await fs.readFile(filePath, 'utf8');
  const loaded = normalizeYamlDates(yamlLoad(raw));
  if (!loaded) {
    return [];
  }
  const parsed = accountsFileSchema.parse(loaded);
  return parsed.accounts;
}

export async function writeAccounts(accounts: Account[], dir?: string): Promise<void> {
  const baseDir = getActiveDir(dir);
  const filePath = assertSafeSubpath(baseDir, 'accounts.yaml');
  const validated = accountsFileSchema.parse({ accounts });
  await writeFileAtomic(filePath, dumpYaml(validated));
}

// ============================================================================
// Transactions
// ============================================================================

export async function readTransactions(dir?: string): Promise<Transaction[]> {
  const baseDir = getActiveDir(dir);
  const filePath = assertSafeSubpath(baseDir, 'transactions.csv');
  if (!(await fileExists(filePath))) {
    return [];
  }
  const raw = await fs.readFile(filePath, 'utf8');
  const lines = raw.replace(/^\uFEFF/, '').split(/\r?\n/);

  let headers: string[] | null = null;
  const transactions: Transaction[] = [];
  const seenCounts = new Map<string, number>();

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }

    const fields = parseCsvLine(rawLine, ',');
    if (!headers) {
      headers = fields.map((h) => h.trim().toLowerCase());
      continue;
    }

    const rowMap: Record<string, string> = {};
    for (let i = 0; i < headers.length; i += 1) {
      rowMap[headers[i]] = (fields[i] ?? '').trim();
    }

    const baseTx = {
      date: rowMap.date ?? '',
      account_id: rowMap.account_id ?? '',
      ticker: (rowMap.ticker ?? '').toUpperCase(),
      type: rowMap.type as TransactionType,
      shares: Number(rowMap.shares ?? '0'),
      price: Number(rowMap.price ?? '0'),
      currency: (rowMap.currency ?? 'NOK').toUpperCase(),
      fx_rate: Number(rowMap.fx_rate || '1'),
      fee: Number(rowMap.fee || '0'),
      note: rowMap.note ?? '',
    };

    const fp = computeTransactionFingerprint(baseTx);
    const count = (seenCounts.get(fp) ?? 0) + 1;
    seenCounts.set(fp, count);

    const validated = transactionSchema.parse({
      ...baseTx,
      id: `${fp}#${count}`,
    });
    transactions.push(validated);
  }

  return transactions;
}

export async function writeTransactions(
  transactions: Array<Omit<Transaction, 'id'>>,
  dir?: string
): Promise<void> {
  const baseDir = getActiveDir(dir);
  const filePath = assertSafeSubpath(baseDir, 'transactions.csv');
  const lines = [CSV_HEADER, ...transactions.map((tx) => serializeTransactionRow(tx))];
  await writeFileAtomic(filePath, `${lines.join('\n')}\n`);
}

function formatNorwegianDecimal(num: number, decimals = 2): string {
  const fixed = num.toFixed(decimals);
  const [intPart, decPart] = fixed.split('.');
  const formattedInt = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return decimals > 0 ? `${formattedInt},${decPart}` : formattedInt;
}

function formatSharesNorwegian(shares: number): string {
  if (Number.isInteger(shares)) {
    return String(shares);
  }
  return formatNorwegianDecimal(shares, 2);
}

function getActionLabelNorwegian(type: TransactionType): string {
  switch (type) {
    case 'buy':
      return 'Kjøp';
    case 'sell':
      return 'Salg';
    case 'dividend':
      return 'Utbytte';
    case 'opening_balance':
      return 'Åpningsbalanse';
    case 'deposit':
      return 'Innskudd';
    case 'withdrawal':
      return 'Uttak';
  }
}

function insertBulletUnderHeading(
  markdown: string,
  heading: string,
  bulletLine: string
): string {
  const lines = markdown.split(/\r?\n/);
  const headingLower = heading.toLowerCase();
  const headingIdx = lines.findIndex((line) => line.trim().toLowerCase() === headingLower);

  if (headingIdx === -1) {
    const trimmedEnd = markdown.trimEnd();
    return `${trimmedEnd}\n\n${heading}\n${bulletLine}\n`;
  }

  // Insert right after the heading (skipping any immediate blank line if desired, or right below heading)
  const insertAt = headingIdx + 1;
  lines.splice(insertAt, 0, bulletLine);
  return `${lines.join('\n').trimEnd()}\n`;
}

export async function appendTransaction(
  input: NewTransactionInput,
  dir?: string
): Promise<{
  transaction: Transaction;
  thesisUpdated: boolean;
  accountCashUpdated: boolean;
}> {
  const baseDir = getActiveDir(dir);
  const validated = newTransactionInputSchema.parse(input);
  const existing = await readTransactions(baseDir);

  const newRow: Omit<Transaction, 'id'> = {
    date: validated.date,
    account_id: validated.account_id,
    ticker: validated.ticker,
    type: validated.type,
    shares: validated.shares,
    price: validated.price,
    currency: validated.currency,
    fx_rate: validated.fx_rate,
    fee: validated.fee,
    note: validated.note.trim(),
  };

  const allRows: Array<Omit<Transaction, 'id'>> = [
    ...existing.map((tx) => ({
      date: tx.date,
      account_id: tx.account_id,
      ticker: tx.ticker,
      type: tx.type,
      shares: tx.shares,
      price: tx.price,
      currency: tx.currency,
      fx_rate: tx.fx_rate,
      fee: tx.fee,
      note: tx.note,
    })),
    newRow,
  ];
  await writeTransactions(allRows, baseDir);

  let accountCashUpdated = false;
  const shouldUpdateCash =
    validated.updateAccountCash !== undefined
      ? validated.updateAccountCash
      : validated.type === 'deposit' || validated.type === 'withdrawal';

  if (shouldUpdateCash && (validated.type === 'deposit' || validated.type === 'withdrawal')) {
    const accounts = await readAccounts(baseDir);
    const idx = accounts.findIndex((a) => a.id === validated.account_id);
    if (idx !== -1) {
      const amount =
        (validated.shares > 0 ? validated.shares : 1) * validated.price * validated.fx_rate;
      const delta = validated.type === 'deposit' ? amount : -amount;
      accounts[idx] = {
        ...accounts[idx],
        cash: Math.round((accounts[idx].cash + delta) * 100) / 100,
      };
      await writeAccounts(accounts, baseDir);
      accountCashUpdated = true;
    }
  }

  let thesisUpdated = false;
  const isEquityTrade =
    validated.ticker !== 'CASH' &&
    (validated.type === 'buy' ||
      validated.type === 'sell' ||
      validated.type === 'dividend' ||
      validated.type === 'opening_balance');

  if (isEquityTrade && newRow.note.length > 0) {
    try {
      const safeTicker = sanitizeTicker(validated.ticker);
      const existingThesis = await readThesis(safeTicker, baseDir);
      if (existingThesis) {
        const actionLabel = getActionLabelNorwegian(validated.type);
        const sharesStr = formatSharesNorwegian(validated.shares);
        const priceStr = formatNorwegianDecimal(validated.price, 2);
        const bulletLine = `- **${validated.date} – ${actionLabel} (${sharesStr} aksjer @ ${priceStr} ${validated.currency}):** ${newRow.note}`;
        const updatedContent = insertBulletUnderHeading(
          existingThesis.content,
          '## Beslutningslogg',
          bulletLine
        );
        const todayIso = new Date().toISOString().slice(0, 10);
        const updatedDate =
          validated.date > existingThesis.frontmatter.last_updated
            ? validated.date
            : todayIso > existingThesis.frontmatter.last_updated
              ? todayIso
              : existingThesis.frontmatter.last_updated;

        await writeThesis(
          safeTicker,
          {
            ...existingThesis.frontmatter,
            last_updated: updatedDate,
          },
          updatedContent,
          baseDir
        );
        thesisUpdated = true;
      }
    } catch {
      // Do not fail the transaction if the ticker is not tracked in companies/
    }
  }

  const fp = computeTransactionFingerprint(newRow);
  const matchingCount = allRows.filter((row) => computeTransactionFingerprint(row) === fp).length;

  return {
    transaction: {
      ...newRow,
      id: `${fp}#${matchingCount}`,
    },
    thesisUpdated,
    accountCashUpdated,
  };
}

// ============================================================================
// Companies
// ============================================================================

export async function listCompanyTickers(dir?: string): Promise<string[]> {
  const baseDir = getActiveDir(dir);
  const companiesDir = assertSafeSubpath(baseDir, 'companies');
  if (!(await fileExists(companiesDir))) {
    return [];
  }
  const entries = await fs.readdir(companiesDir, { withFileTypes: true });
  const tickers: string[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) {
      continue;
    }
    const companyFile = path.join(companiesDir, entry.name, 'company.yaml');
    if (await fileExists(companyFile)) {
      tickers.push(entry.name);
    }
  }
  return tickers.sort((a, b) => a.localeCompare(b));
}

export async function readCompany(ticker: string, dir?: string): Promise<CompanyConfig | null> {
  const baseDir = getActiveDir(dir);
  const safeTicker = sanitizeTicker(ticker);
  const filePath = assertSafeSubpath(baseDir, 'companies', safeTicker, 'company.yaml');
  if (!(await fileExists(filePath))) {
    return null;
  }
  const raw = await fs.readFile(filePath, 'utf8');
  const loaded = normalizeYamlDates(yamlLoad(raw));
  return companyConfigSchema.parse(loaded);
}

export async function writeCompany(company: CompanyConfig, dir?: string): Promise<CompanyConfig> {
  const baseDir = getActiveDir(dir);
  const validated = companyConfigSchema.parse(company);
  const safeTicker = sanitizeTicker(validated.ticker);
  const filePath = assertSafeSubpath(baseDir, 'companies', safeTicker, 'company.yaml');
  await writeFileAtomic(filePath, dumpYaml(validated));
  return validated;
}

export async function readAllCompanies(dir?: string): Promise<CompanyConfig[]> {
  const tickers = await listCompanyTickers(dir);
  const results = await Promise.all(tickers.map((ticker) => readCompany(ticker, dir)));
  return results.filter((c): c is CompanyConfig => c !== null);
}

// ============================================================================
// Thesis
// ============================================================================

function parseDecisionLogLine(line: string): DecisionLogEntry | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith('-')) {
    return null;
  }
  const body = trimmed.replace(/^-\s*/, '');

  // Pattern: **2026-09-12 – Kjøp (30 aksjer @ 259,40 NOK):** Note text
  const boldMatch = body.match(/^\*\*(\d{4}-\d{2}-\d{2})\s*[–-]\s*([^*:]+?):?\*\*:?\s*(.*)$/);
  if (boldMatch) {
    const date = boldMatch[1];
    const headerPart = boldMatch[2].trim();
    const note = boldMatch[3].trim();
    const parenMatch = headerPart.match(/^([^(]+?)\s*\(([^)]+)\)$/);
    const action = parenMatch ? parenMatch[1].trim() : headerPart;
    const details = parenMatch ? parenMatch[2].trim() : '';
    return {
      date,
      action,
      details,
      note,
      rawLine: trimmed,
    };
  }

  // Fallback pattern: 2026-09-12: Note text
  const simpleMatch = body.match(/^(\d{4}-\d{2}-\d{2})\s*[–:-]\s*(.*)$/);
  if (simpleMatch) {
    return {
      date: simpleMatch[1],
      action: 'Notat',
      details: '',
      note: simpleMatch[2].trim(),
      rawLine: trimmed,
    };
  }

  return {
    date: '',
    action: 'Notat',
    details: '',
    note: body,
    rawLine: trimmed,
  };
}

export function parseThesisSections(content: string): ThesisSections {
  const coreMatch = content.match(/\*\*Kjernetese:\*\*\s*([^\n]+(?:\n(?!##|\*\*|\s*$)[^\n]+)*)/i);
  const coreThesis = coreMatch ? coreMatch[1].trim() : '';

  const sectionBuckets = new Map<string, string[]>();
  let currentHeading: string | null = null;

  for (const line of content.split(/\r?\n/)) {
    const headingMatch = line.match(/^##\s+(.+)$/);
    if (headingMatch) {
      currentHeading = headingMatch[1].trim().toLowerCase();
      if (!sectionBuckets.has(currentHeading)) {
        sectionBuckets.set(currentHeading, []);
      }
      continue;
    }
    if (currentHeading) {
      sectionBuckets.get(currentHeading)?.push(line);
    }
  }

  const extractBullets = (matchers: string[]): string[] => {
    for (const [heading, lines] of sectionBuckets.entries()) {
      if (matchers.some((m) => heading.includes(m))) {
        return lines
          .map((l) => l.trim())
          .filter((l) => l.startsWith('-'))
          .map((l) => l.replace(/^-\s*/, '').trim())
          .filter((l) => l.length > 0);
      }
    }
    return [];
  };

  const extractRawDecisionLines = (): DecisionLogEntry[] => {
    for (const [heading, lines] of sectionBuckets.entries()) {
      if (heading.includes('beslutningslogg')) {
        return lines
          .map((l) => parseDecisionLogLine(l))
          .filter((entry): entry is DecisionLogEntry => entry !== null);
      }
    }
    return [];
  };

  return {
    coreThesis,
    moat: extractBullets(['vollgrav', 'konkurransefortrinn']),
    catalysts: extractBullets(['katalysator']),
    risks: extractBullets(['risiko']),
    killCriteria: extractBullets(['salgsregler', 'kill criteria']),
    decisionLog: extractRawDecisionLines(),
    newsNotes: extractBullets(['nyhetsnotat', 'nyheter']),
  };
}

export async function readThesis(ticker: string, dir?: string): Promise<ThesisDocument | null> {
  const baseDir = getActiveDir(dir);
  const safeTicker = sanitizeTicker(ticker);
  const filePath = assertSafeSubpath(baseDir, 'companies', safeTicker, 'thesis.md');
  if (!(await fileExists(filePath))) {
    return null;
  }
  const raw = await fs.readFile(filePath, 'utf8');
  const parsed = matter(raw);
  const normalizedData = normalizeYamlDates(parsed.data);
  const frontmatter = thesisFrontmatterSchema.parse(normalizedData);
  const content = parsed.content.trim();
  return {
    frontmatter,
    content,
    sections: parseThesisSections(content),
  };
}

export async function writeThesis(
  ticker: string,
  frontmatter: ThesisFrontmatter,
  content: string,
  dir?: string
): Promise<ThesisDocument> {
  const baseDir = getActiveDir(dir);
  const safeTicker = sanitizeTicker(ticker);
  const validatedFm = thesisFrontmatterSchema.parse({
    ...frontmatter,
    ticker: safeTicker,
  });
  const filePath = assertSafeSubpath(baseDir, 'companies', safeTicker, 'thesis.md');

  const yamlBlock = dumpYaml(validatedFm).trimEnd();
  const cleanBody = content.trim();
  const markdown = `---\n${yamlBlock}\n---\n\n${cleanBody}\n`;

  await writeFileAtomic(filePath, markdown);

  return {
    frontmatter: validatedFm,
    content: cleanBody,
    sections: parseThesisSections(cleanBody),
  };
}

export async function saveNewsNote(
  input: SaveNewsNoteInput,
  dir?: string
): Promise<{ thesis: ThesisDocument; appendedLine: string }> {
  const baseDir = getActiveDir(dir);
  const validated = saveNewsNoteInputSchema.parse(input);
  const safeTicker = sanitizeTicker(validated.ticker);
  const existing = await readThesis(safeTicker, baseDir);
  if (!existing) {
    throw new NotFoundError(`Fant ikke thesis.md for ${safeTicker}`);
  }

  const date = validated.date && /^\d{4}-\d{2}-\d{2}$/.test(validated.date)
    ? validated.date
    : new Date().toISOString().slice(0, 10);
  const sourcePart = validated.source ? ` (${validated.source})` : '';
  const titlePart = validated.url ? `[${validated.title}](${validated.url})` : validated.title;
  const summaryPart = validated.summary ? ` ${validated.summary}` : '';
  const bulletLine = `- **${date} – Nyhet${sourcePart}:** ${titlePart}.${summaryPart}`.replace(/\.\s*$/, '.');

  const heading =
    validated.section === 'decision_log' ? '## Beslutningslogg' : '## Nyhetsnotater';
  const updatedContent = insertBulletUnderHeading(existing.content, heading, bulletLine);

  const todayIso = new Date().toISOString().slice(0, 10);
  const updatedThesis = await writeThesis(
    safeTicker,
    {
      ...existing.frontmatter,
      last_updated: todayIso > existing.frontmatter.last_updated ? todayIso : existing.frontmatter.last_updated,
    },
    updatedContent,
    baseDir
  );

  return {
    thesis: updatedThesis,
    appendedLine: bulletLine,
  };
}

// ============================================================================
// Valuation
// ============================================================================

export async function readValuation(
  ticker: string,
  dir?: string
): Promise<ValuationConfig | null> {
  const baseDir = getActiveDir(dir);
  const safeTicker = sanitizeTicker(ticker);
  const filePath = assertSafeSubpath(baseDir, 'companies', safeTicker, 'valuation.yaml');
  if (!(await fileExists(filePath))) {
    return null;
  }
  const raw = await fs.readFile(filePath, 'utf8');
  const loaded = normalizeYamlDates(yamlLoad(raw));
  return valuationConfigSchema.parse(loaded);
}

export async function writeValuation(
  valuation: ValuationConfig,
  dir?: string
): Promise<ValuationConfig> {
  const baseDir = getActiveDir(dir);
  const validated = valuationConfigSchema.parse(valuation);
  const safeTicker = sanitizeTicker(validated.ticker);
  const filePath = assertSafeSubpath(baseDir, 'companies', safeTicker, 'valuation.yaml');
  await writeFileAtomic(filePath, dumpYaml(validated));
  return validated;
}

// ============================================================================
// Quarters & Notes
// ============================================================================

export async function readQuartersMetrics(
  ticker: string,
  dir?: string
): Promise<CompanyQuartersFile | null> {
  const baseDir = getActiveDir(dir);
  const safeTicker = sanitizeTicker(ticker);
  const filePath = assertSafeSubpath(baseDir, 'companies', safeTicker, 'quarters', 'metrics.yaml');
  if (!(await fileExists(filePath))) {
    return null;
  }
  const raw = await fs.readFile(filePath, 'utf8');
  const loaded = normalizeYamlDates(yamlLoad(raw));
  return companyQuartersFileSchema.parse(loaded);
}

export async function writeQuartersMetrics(
  data: CompanyQuartersFile,
  dir?: string
): Promise<CompanyQuartersFile> {
  const baseDir = getActiveDir(dir);
  const validated = companyQuartersFileSchema.parse(data);
  const safeTicker = sanitizeTicker(validated.ticker);
  const filePath = assertSafeSubpath(baseDir, 'companies', safeTicker, 'quarters', 'metrics.yaml');
  await writeFileAtomic(filePath, dumpYaml(validated));
  return validated;
}

export async function readQuarterNote(
  ticker: string,
  period: string,
  dir?: string
): Promise<QuarterNote | null> {
  const baseDir = getActiveDir(dir);
  const safeTicker = sanitizeTicker(ticker);
  const safePeriod = sanitizePeriod(period);
  const filePath = assertSafeSubpath(
    baseDir,
    'companies',
    safeTicker,
    'quarters',
    `${safePeriod}.md`
  );
  if (!(await fileExists(filePath))) {
    return null;
  }
  const raw = await fs.readFile(filePath, 'utf8');
  const parsed = matter(raw);
  const frontmatter = quarterNoteFrontmatterSchema.parse(normalizeYamlDates(parsed.data));
  return {
    frontmatter,
    content: parsed.content.trim(),
  };
}

export async function listQuarterNotes(
  ticker: string,
  dir?: string
): Promise<Record<string, QuarterNote>> {
  const baseDir = getActiveDir(dir);
  const safeTicker = sanitizeTicker(ticker);
  const quartersDir = assertSafeSubpath(baseDir, 'companies', safeTicker, 'quarters');
  if (!(await fileExists(quartersDir))) {
    return {};
  }
  const entries = await fs.readdir(quartersDir, { withFileTypes: true });
  const notes: Record<string, QuarterNote> = {};
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.md')) {
      continue;
    }
    const period = entry.name.slice(0, -3);
    try {
      const note = await readQuarterNote(safeTicker, period, baseDir);
      if (note) {
        notes[note.frontmatter.period] = note;
      }
    } catch {
      // Skip non-conforming markdown files
    }
  }
  return notes;
}

export async function writeQuarterNote(
  ticker: string,
  note: QuarterNote,
  dir?: string
): Promise<QuarterNote> {
  const baseDir = getActiveDir(dir);
  const safeTicker = sanitizeTicker(ticker);
  const safePeriod = sanitizePeriod(note.frontmatter.period);
  const validatedFm = quarterNoteFrontmatterSchema.parse({
    ...note.frontmatter,
    ticker: safeTicker,
    period: safePeriod,
  });
  const filePath = assertSafeSubpath(
    baseDir,
    'companies',
    safeTicker,
    'quarters',
    `${safePeriod}.md`
  );
  const yamlBlock = dumpYaml(validatedFm).trimEnd();
  const cleanBody = note.content.trim();
  const markdown = `---\n${yamlBlock}\n---\n\n${cleanBody}\n`;
  await writeFileAtomic(filePath, markdown);
  return {
    frontmatter: validatedFm,
    content: cleanBody,
  };
}

export async function upsertQuarter(
  ticker: string,
  input: UpsertQuarterInput,
  dir?: string
): Promise<{ metrics: CompanyQuartersFile; note: QuarterNote | null }> {
  const baseDir = getActiveDir(dir);
  const safeTicker = sanitizeTicker(ticker);
  const validated = upsertQuarterInputSchema.parse(input);
  const company = await readCompany(safeTicker, baseDir);
  if (!company) {
    throw new NotFoundError(`Fant ikke selskap ${safeTicker}`);
  }

  const existingMetrics =
    (await readQuartersMetrics(safeTicker, baseDir)) ?? {
      ticker: safeTicker,
      currency: company.currency,
      custom_kpis: [],
      quarters: [],
    };

  const todayIso = new Date().toISOString().slice(0, 10);
  const existingIdx = existingMetrics.quarters.findIndex((q) => q.period === validated.period);

  let updatedEntry: QuarterMetricEntry;
  if (existingIdx !== -1) {
    const prev = existingMetrics.quarters[existingIdx];
    updatedEntry = {
      period: validated.period,
      date: validated.date ?? prev.date,
      revenue: validated.revenue !== undefined ? validated.revenue : prev.revenue,
      yoy_growth_pct:
        validated.yoy_growth_pct !== undefined ? validated.yoy_growth_pct : prev.yoy_growth_pct,
      operating_margin_pct:
        validated.operating_margin_pct !== undefined
          ? validated.operating_margin_pct
          : prev.operating_margin_pct,
      eps: validated.eps !== undefined ? validated.eps : prev.eps,
      fcf: validated.fcf !== undefined ? validated.fcf : prev.fcf,
      reviewed: validated.reviewed !== undefined ? validated.reviewed : prev.reviewed,
      thesis_impact: validated.thesis_impact ?? prev.thesis_impact,
      kpis: validated.kpis !== undefined ? { ...prev.kpis, ...validated.kpis } : prev.kpis,
    };
    existingMetrics.quarters[existingIdx] = updatedEntry;
  } else {
    updatedEntry = {
      period: validated.period,
      date: validated.date ?? todayIso,
      revenue: validated.revenue ?? null,
      yoy_growth_pct: validated.yoy_growth_pct ?? null,
      operating_margin_pct: validated.operating_margin_pct ?? null,
      eps: validated.eps ?? null,
      fcf: validated.fcf ?? null,
      reviewed: validated.reviewed ?? false,
      thesis_impact: validated.thesis_impact ?? 'Uendret',
      kpis: validated.kpis ?? {},
    };
    existingMetrics.quarters.push(updatedEntry);
  }

  existingMetrics.quarters.sort((a, b) => a.period.localeCompare(b.period));

  if (validated.custom_kpis) {
    existingMetrics.custom_kpis = validated.custom_kpis;
  }

  const savedMetrics = await writeQuartersMetrics(existingMetrics, baseDir);

  let savedNote: QuarterNote | null = null;
  if (validated.noteContent !== undefined || validated.pdf_url !== undefined) {
    const prevNote = await readQuarterNote(safeTicker, validated.period, baseDir);
    const noteBody =
      validated.noteContent ??
      prevNote?.content ??
      `# ${safeTicker} – ${validated.period} kvartalsnotat\n\n## Hovedpunkter\n- \n\n## Guiding vs. faktisk\n- \n\n## Tese-sjekk: ${updatedEntry.thesis_impact}\n`;

    savedNote = await writeQuarterNote(
      safeTicker,
      {
        frontmatter: {
          ticker: safeTicker,
          period: validated.period,
          date: updatedEntry.date,
          thesis_impact: updatedEntry.thesis_impact,
          pdf_url: validated.pdf_url ?? prevNote?.frontmatter.pdf_url ?? company.ir_url ?? '',
        },
        content: noteBody,
      },
      baseDir
    );
  } else {
    savedNote = await readQuarterNote(safeTicker, validated.period, baseDir);
  }

  return { metrics: savedMetrics, note: savedNote };
}

// ============================================================================
// Briefs
// ============================================================================

export async function readBriefs(dir?: string): Promise<BriefDocument[]> {
  const baseDir = getActiveDir(dir);
  const briefsDir = assertSafeSubpath(baseDir, 'briefs');
  if (!(await fileExists(briefsDir))) {
    return [];
  }
  const entries = await fs.readdir(briefsDir, { withFileTypes: true });
  const briefs: BriefDocument[] = [];

  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.md')) {
      continue;
    }
    try {
      const safeName = sanitizeFilename(entry.name);
      const filePath = assertSafeSubpath(briefsDir, safeName);
      const raw = await fs.readFile(filePath, 'utf8');
      const parsed = matter(raw);
      const normalized = normalizeYamlDates(parsed.data);
      const frontmatter = briefFrontmatterSchema.parse(normalized);
      briefs.push({
        slug: safeName.slice(0, -3),
        filename: safeName,
        frontmatter,
        content: parsed.content.trim(),
      });
    } catch {
      // Ignore malformed markdown files in briefs/
    }
  }

  return briefs.sort((a, b) => b.frontmatter.date.localeCompare(a.frontmatter.date));
}

// ============================================================================
// Add Company (Creates full folder scaffold)
// ============================================================================

export async function addCompany(input: AddCompanyInput, dir?: string): Promise<CompanyBundle> {
  const baseDir = getActiveDir(dir);
  const validated = addCompanyInputSchema.parse(input);
  const safeTicker = sanitizeTicker(validated.ticker);
  const existing = await readCompany(safeTicker, baseDir);
  if (existing) {
    throw new ConflictError(`Selskapet ${safeTicker} finnes allerede i porteføljen/watchlist.`);
  }

  const todayIso = new Date().toISOString().slice(0, 10);

  const companyConfig: CompanyConfig = {
    ticker: safeTicker,
    name: validated.name,
    exchange: validated.exchange,
    currency: validated.currency,
    sector: validated.sector,
    country: validated.country,
    status: validated.status,
    next_earnings_date: validated.next_earnings_date ?? null,
    website: validated.website ?? '',
    ir_url: validated.ir_url ?? '',
    newsweb_issuer:
      validated.newsweb_issuer ??
      (safeTicker.endsWith('.OL') ? safeTicker.replace(/\.OL$/, '') : ''),
    tags: validated.tags,
  };

  const thesisFrontmatter: ThesisFrontmatter = {
    ticker: safeTicker,
    status: validated.status,
    conviction: validated.conviction,
    target_weight_pct: validated.target_weight_pct,
    last_updated: todayIso,
  };

  const thesisBody = `# ${validated.name} (${safeTicker})

**Kjernetese:** Beskriv kjernetesen i 1–2 tydelige setninger.

## Vollgrav / konkurransefortrinn
- 

## Katalysatorer
- 

## Risikoer
- 

## Salgsregler (Kill criteria)
- 

## Beslutningslogg
- **${todayIso} – Opprettet:** Lagt til i ${validated.status === 'portfolio' ? 'Portefølje' : 'Watchlist'}.`;

  const price = validated.current_price ?? null;
  const baselineEps = validated.baseline?.eps ?? null;
  const baselineFcf = validated.baseline?.fcf_per_share ?? null;
  const baselineRev = validated.baseline?.revenue_per_share ?? null;
  const baselineNetDebt = validated.baseline?.net_debt_per_share ?? 0;
  const baselineShares = validated.baseline?.shares_millions ?? null;

  const currentPe =
    price !== null && baselineEps !== null && baselineEps > 0
      ? Math.min(45, Math.max(8, Math.round((price / baselineEps) * 10) / 10))
      : 15;

  const valuationConfig: ValuationConfig = {
    ticker: safeTicker,
    currency: validated.currency,
    active_model: 'driver',
    horizon_years: 4,
    current_price_override: price,
    buy_below: price !== null ? Math.round(price * 0.9 * 100) / 100 : null,
    sell_above: price !== null ? Math.round(price * 1.45 * 100) / 100 : null,
    baseline: {
      revenue_per_share: baselineRev,
      eps: baselineEps,
      fcf_per_share: baselineFcf,
      net_debt_per_share: baselineNetDebt,
      shares_millions: baselineShares,
    },
    probabilities: {
      bear: 25,
      base: 50,
      bull: 25,
    },
    driver_model: {
      metric: baselineEps !== null && baselineEps > 0 ? 'eps' : 'fcf_per_share',
      multiple_label: baselineEps !== null && baselineEps > 0 ? 'P/E' : 'P/FCF',
      scenarios: {
        bear: {
          metric_cagr_pct: 2.0,
          buyback_pct: 0.0,
          dividend_yield_pct: 0.0,
          exit_multiple: Math.max(6, Math.round(currentPe * 0.75 * 10) / 10),
        },
        base: {
          metric_cagr_pct: 8.0,
          buyback_pct: 0.0,
          dividend_yield_pct: 0.0,
          exit_multiple: currentPe,
        },
        bull: {
          metric_cagr_pct: 14.0,
          buyback_pct: 0.0,
          dividend_yield_pct: 0.0,
          exit_multiple: Math.round(currentPe * 1.2 * 10) / 10,
        },
      },
    },
    dcf_model: {
      fcf_per_share: baselineFcf,
      growth_years_1_5_pct: 8.0,
      discount_rate_pct: 10.0,
      terminal_growth_pct: 2.0,
      net_debt_per_share: baselineNetDebt,
    },
    target_price_model: {
      dividend_yield_pct: 0.0,
      scenarios: {
        bear: price !== null ? Math.round(price * 0.85 * 100) / 100 : null,
        base: price !== null ? Math.round(price * 1.35 * 100) / 100 : null,
        bull: price !== null ? Math.round(price * 1.75 * 100) / 100 : null,
      },
    },
  };

  const quartersFile: CompanyQuartersFile = {
    ticker: safeTicker,
    currency: validated.currency,
    custom_kpis: [],
    quarters: [],
  };

  const company = await writeCompany(companyConfig, baseDir);
  const thesis = await writeThesis(safeTicker, thesisFrontmatter, thesisBody, baseDir);
  const valuation = await writeValuation(valuationConfig, baseDir);
  const quarters = await writeQuartersMetrics(quartersFile, baseDir);

  return { company, thesis, valuation, quarters };
}
