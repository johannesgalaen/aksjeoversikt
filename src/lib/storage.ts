import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import matter from 'gray-matter';
import { dump as yamlDump, load as yamlLoad } from 'js-yaml';
import {
  ALLOWED_IMAGE_EXTENSIONS,
  ALLOWED_QUARTER_FILE_EXTENSIONS,
  assertSafeSubpath,
  buildSafeUploadedFilename,
  resolveDataDir,
  sanitizeFilename,
  sanitizePeriod,
  sanitizeTicker,
  validateSafeFilenameWithExtension,
} from './data-dir';
import {
  BSU_YEARLY_LIMIT_NOK,
  computeAutomaticSavingsInterestPayouts,
  computeSavingsAccountMetrics,
} from './savings';
import {
  accountSchema,
  accountsFileSchema,
  addCompanyInputSchema,
  briefFrontmatterSchema,
  companyConfigSchema,
  companyDividendsConfigSchema,
  companyQuartersFileSchema,
  createAccountInputSchema,
  newTransactionInputSchema,
  quarterNoteFrontmatterSchema,
  savingsEventInputSchema,
  saveNewsNoteInputSchema,
  thesisFrontmatterSchema,
  transactionSchema,
  updateAccountInputSchema,
  upsertQuarterInputSchema,
  valuationConfigSchema,
  valuationHistoryFileSchema,
} from './schemas';
import {
  buildRequiredThesisQuestionsTemplate,
  restoreRelativeThesisAssetUrls,
  splitThesisMarkdown,
} from './thesis-markdown';
import type {
  Account,
  AddCompanyInput,
  BriefDocument,
  CompanyBundle,
  CompanyConfig,
  CompanyDividendsConfig,
  CompanyQuartersFile,
  CreateAccountInput,
  DecisionLogEntry,
  NewTransactionInput,
  QuarterDocument,
  QuarterDocumentType,
  QuarterMetricEntry,
  QuarterNote,
  SavingsAccountMetrics,
  SavingsEventInput,
  SaveNewsNoteInput,
  ThesisDocument,
  ThesisFrontmatter,
  ThesisMetaInfo,
  ThesisSections,
  Transaction,
  TransactionType,
  UpdateAccountInput,
  UpsertQuarterInput,
  ValuationConfig,
  ValuationHistoryEntry,
} from './types';

export class ValidationError extends Error {
  readonly statusCode = 400;
  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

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

const CSV_HEADER_BASE = 'date,account_id,ticker,type,shares,price,currency,fx_rate,fee,note';
const CSV_HEADER_EXTENDED =
  'date,account_id,ticker,type,shares,price,currency,fx_rate,fee,note,withholding_tax_pct,withholding_tax_amount,gross_amount,is_extraordinary';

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

/**
 * Preserves at least 2 and up to 4 decimals on prices / GAV (e.g. Nordnet 4-decimal fund/stock GAV).
 */
function formatPriceCsv(num: number): string {
  const fixed4 = num.toFixed(4);
  const trimmed = fixed4.replace(/0+$/, '');
  const dotIdx = trimmed.indexOf('.');
  if (dotIdx === -1) return `${trimmed}.00`;
  const decimals = trimmed.length - dotIdx - 1;
  if (decimals < 2) {
    return `${trimmed}${'0'.repeat(2 - decimals)}`;
  }
  return trimmed;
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

function serializeTransactionRow(tx: Omit<Transaction, 'id'>, extended: boolean): string {
  const base = [
    escapeCsvField(tx.date),
    escapeCsvField(tx.account_id),
    escapeCsvField(tx.ticker),
    escapeCsvField(tx.type),
    formatNumberCsv(tx.shares, 6),
    formatPriceCsv(tx.price),
    escapeCsvField(tx.currency),
    tx.fx_rate.toFixed(4),
    formatNumberCsv(tx.fee, 2),
    escapeCsvField(tx.note),
  ];
  if (!extended) {
    return base.join(',');
  }
  return [
    ...base,
    tx.withholding_tax_pct !== undefined && tx.withholding_tax_pct !== null
      ? formatNumberCsv(tx.withholding_tax_pct, 2)
      : '',
    tx.withholding_tax_amount !== undefined && tx.withholding_tax_amount !== null
      ? formatNumberCsv(tx.withholding_tax_amount, 4)
      : '',
    tx.gross_amount !== undefined && tx.gross_amount !== null
      ? formatNumberCsv(tx.gross_amount, 4)
      : '',
    tx.is_extraordinary ? 'true' : '',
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

function slugifyAccountId(name: string, type: string): string {
  const base = name
    .toLowerCase()
    .replace(/æ/g, 'ae')
    .replace(/ø/g, 'o')
    .replace(/å/g, 'a')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 44);
  return base || type.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'konto';
}

function stripTransactionId(tx: Transaction): Omit<Transaction, 'id'> {
  return {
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
    withholding_tax_pct: tx.withholding_tax_pct ?? null,
    withholding_tax_amount: tx.withholding_tax_amount ?? null,
    gross_amount: tx.gross_amount ?? null,
    is_extraordinary: tx.is_extraordinary ?? false,
  };
}

/**
 * Creates a new investment or savings account (#17).
 * For savings accounts: initializes `rate_history` + `opening_date`, and when `initial_balance > 0`,
 * atomically adds an `opening_balance` CASH row in `transactions.csv` with `updateAccountCash: false`
 * so the account starts 100% reconciled ("Avstemt mot logg") with zero double-counting!
 */
export async function createAccount(
  input: CreateAccountInput,
  dir?: string
): Promise<{
  account: Account;
  transaction?: Transaction;
}> {
  const baseDir = getActiveDir(dir);
  const validated = createAccountInputSchema.parse(input);
  const accounts = await readAccounts(baseDir);

  const id = validated.id ?? slugifyAccountId(validated.name, validated.type);
  if (accounts.some((a) => a.id.toLowerCase() === id.toLowerCase())) {
    throw new ConflictError(`En konto med ID "${id}" finnes allerede.`);
  }

  const openingDate = validated.opening_date ?? new Date().toISOString().slice(0, 10);
  const initialBalance = Math.round((validated.initial_balance ?? 0) * 100) / 100;

  let newAccount: Account;
  if (validated.category === 'savings') {
    const ratePct =
      validated.interest_rate_pct !== undefined && validated.interest_rate_pct !== null
        ? validated.interest_rate_pct
        : 0;
    newAccount = accountSchema.parse({
      id,
      name: validated.name,
      provider: validated.provider,
      type: validated.type,
      category: 'savings',
      currency: validated.currency,
      cash: initialBalance,
      interest_rate_pct: ratePct,
      opening_date: openingDate,
      rate_history: [
        {
          effective_date: openingDate,
          rate_pct: ratePct,
          note: 'Opprettet konto',
        },
      ],
    });
  } else {
    newAccount = accountSchema.parse({
      id,
      name: validated.name,
      provider: validated.provider,
      type: validated.type,
      category: 'investment',
      currency: validated.currency,
      cash: initialBalance,
      opening_date: openingDate,
    });
  }

  await writeAccounts([...accounts, newAccount], baseDir);

  let openingTx: Transaction | undefined;
  if (validated.category === 'savings' && initialBalance > 0) {
    const res = await appendTransaction(
      {
        date: openingDate,
        account_id: id,
        ticker: 'CASH',
        type: 'opening_balance',
        shares: 1,
        price: initialBalance,
        currency: validated.currency,
        fx_rate: 1,
        fee: 0,
        note: `Åpningsbalanse ${validated.name}`,
        updateAccountCash: false,
      },
      baseDir
    );
    openingTx = res.transaction;
  }

  return {
    account: newAccount,
    transaction: openingTx,
  };
}

/**
 * Updates metadata (name, provider, type, currency, opening_date, cash) for an existing account (#17).
 */
export async function updateAccount(
  id: string,
  patch: UpdateAccountInput,
  dir?: string
): Promise<Account> {
  const baseDir = getActiveDir(dir);
  const validated = updateAccountInputSchema.parse(patch);
  const accounts = await readAccounts(baseDir);
  const idx = accounts.findIndex((a) => a.id === id);
  if (idx === -1) {
    throw new NotFoundError(`Fant ikke konto "${id}".`);
  }

  const current = accounts[idx];
  if (current.category === 'savings' && validated.cash !== undefined && validated.cash < 0) {
    throw new ValidationError('Sparekonto kan ikke ha negativ saldo.');
  }

  const updated = accountSchema.parse({
    ...current,
    ...(validated.name !== undefined ? { name: validated.name } : {}),
    ...(validated.provider !== undefined ? { provider: validated.provider } : {}),
    ...(validated.type !== undefined ? { type: validated.type } : {}),
    ...(validated.currency !== undefined ? { currency: validated.currency } : {}),
    ...(validated.cash !== undefined ? { cash: Math.round(validated.cash * 100) / 100 } : {}),
    ...(validated.interest_rate_pct !== undefined
      ? { interest_rate_pct: validated.interest_rate_pct }
      : {}),
    ...(validated.opening_date !== undefined ? { opening_date: validated.opening_date } : {}),
  });

  accounts[idx] = updated;
  await writeAccounts(accounts, baseDir);
  return updated;
}

/**
 * Deletes an account from `accounts.yaml` (#17).
 * Throws ConflictError (409) if transactions belong to the account and `!options.force`.
 * When `options.force` is true, atomically removes that account's transactions from `transactions.csv`.
 */
export async function deleteAccount(
  id: string,
  options: { force?: boolean } = {},
  dir?: string
): Promise<{ deletedId: string; deletedTransactionsCount: number }> {
  const baseDir = getActiveDir(dir);
  const [accounts, transactions] = await Promise.all([
    readAccounts(baseDir),
    readTransactions(baseDir),
  ]);

  const idx = accounts.findIndex((a) => a.id === id);
  if (idx === -1) {
    throw new NotFoundError(`Fant ikke konto "${id}".`);
  }

  const matchingTxs = transactions.filter((tx) => tx.account_id === id);
  if (matchingTxs.length > 0 && !options.force) {
    throw new ConflictError(
      `Kontoen "${accounts[idx].name}" har ${matchingTxs.length} transaksjon${
        matchingTxs.length === 1 ? '' : 'er'
      }. Bekreft tvungen sletting (force=true) for å fjerne både konto og tilhørende transaksjoner.`
    );
  }

  if (matchingTxs.length > 0 && options.force) {
    const remaining = transactions.filter((tx) => tx.account_id !== id).map(stripTransactionId);
    await writeTransactions(remaining, baseDir);
  }

  const remainingAccounts = accounts.filter((a) => a.id !== id);
  await writeAccounts(remainingAccounts, baseDir);

  return {
    deletedId: id,
    deletedTransactionsCount: matchingTxs.length,
  };
}

/**
 * Atomically deletes one or more transactions by ID (#19).
 * For any affected savings accounts (`category === 'savings'`), recalculates `account.cash`
 * strictly from remaining savings transactions (`opening_balance + deposit + interest - withdrawal`, min 0)
 * and persists `accounts.yaml` atomically.
 */
export async function deleteTransactionsByIds(
  ids: string[],
  dir?: string
): Promise<{ deletedCount: number; deletedIds: string[] }> {
  const baseDir = getActiveDir(dir);
  const requestedSet = new Set(ids.map((id) => id.trim()).filter(Boolean));
  if (requestedSet.size === 0) {
    throw new ValidationError('Minst én transaksjons-ID må oppgis.');
  }

  const [existing, accounts] = await Promise.all([
    readTransactions(baseDir),
    readAccounts(baseDir),
  ]);

  const deletedIds: string[] = [];
  const affectedAccountIds = new Set<string>();
  const remainingTxs: Transaction[] = [];

  for (const tx of existing) {
    if (requestedSet.has(tx.id)) {
      deletedIds.push(tx.id);
      affectedAccountIds.add(tx.account_id);
    } else {
      remainingTxs.push(tx);
    }
  }

  if (deletedIds.length === 0) {
    throw new NotFoundError('Fant ingen transaksjoner som matchet oppgitte ID-er.');
  }

  await writeTransactions(remainingTxs.map(stripTransactionId), baseDir);

  // Recalculate cash for affected savings accounts from remaining savings transactions
  let accountsChanged = false;
  const nextAccounts = accounts.map((acc) => {
    if (acc.category !== 'savings' || !affectedAccountIds.has(acc.id)) {
      return acc;
    }
    const accTxs = remainingTxs.filter(
      (tx) =>
        tx.account_id === acc.id &&
        (tx.type === 'opening_balance' ||
          tx.type === 'deposit' ||
          tx.type === 'withdrawal' ||
          tx.type === 'interest')
    );
    let balance = 0;
    for (const tx of accTxs) {
      const amount = (tx.shares > 0 ? tx.shares : 1) * tx.price * (tx.fx_rate > 0 ? tx.fx_rate : 1);
      if (tx.type === 'withdrawal') {
        balance -= amount;
      } else {
        balance += amount;
      }
    }
    const nextCash = Math.max(0, Math.round(balance * 100) / 100);
    accountsChanged = true;
    return {
      ...acc,
      cash: nextCash,
    };
  });

  if (accountsChanged) {
    await writeAccounts(nextAccounts, baseDir);
  }

  return {
    deletedCount: deletedIds.length,
    deletedIds,
  };
}

/**
 * Atomically removes any existing `opening_balance` rows matching `(accountId, ticker)`
 * before inserting an updated `opening_balance` during idempotent Nordnet re-import (#18).
 */
export async function removeOpeningBalancesForAccountTicker(
  accountId: string,
  ticker: string,
  dir?: string
): Promise<number> {
  const baseDir = getActiveDir(dir);
  const existing = await readTransactions(baseDir);
  const targetAcc = accountId.trim().toLowerCase();
  const targetTicker = ticker.trim().toUpperCase();

  let removedCount = 0;
  const remaining: Array<Omit<Transaction, 'id'>> = [];
  for (const tx of existing) {
    if (
      tx.type === 'opening_balance' &&
      tx.account_id.trim().toLowerCase() === targetAcc &&
      tx.ticker.trim().toUpperCase() === targetTicker
    ) {
      removedCount += 1;
      continue;
    }
    remaining.push(stripTransactionId(tx));
  }

  if (removedCount > 0) {
    await writeTransactions(remaining, baseDir);
  }
  return removedCount;
}

// ============================================================================
// #25: Automatic Savings Interest Booking (100% Idempotent + In-Flight Mutex)
// ============================================================================

const savingsSyncInFlight = new Map<
  string,
  Promise<{ createdCount: number; transactions: Transaction[] }>
>();

/**
 * Automatically books completed-period interest transactions for savings accounts (#25):
 * - High-yield savings (`type !== 'BSU'`): monthly on `YYYY-MM-01`
 * - BSU (`type === 'BSU'`): annually on `YYYY-01-01`
 * Strictly idempotent (+/- 5 days guard) and serialized per `dir` via an in-flight mutex.
 */
export async function syncAutomaticSavingsInterest(
  dir?: string,
  referenceDate: Date = new Date()
): Promise<{ createdCount: number; transactions: Transaction[] }> {
  const baseDir = getActiveDir(dir);
  const lockKey = path.resolve(baseDir);

  const existingPromise = savingsSyncInFlight.get(lockKey);
  if (existingPromise) {
    return existingPromise;
  }

  const run = (async (): Promise<{ createdCount: number; transactions: Transaction[] }> => {
    const [accounts, transactions] = await Promise.all([
      readAccounts(baseDir),
      readTransactions(baseDir),
    ]);

    const savingsAccounts = accounts.filter((a) => a.category === 'savings');
    if (savingsAccounts.length === 0) {
      return { createdCount: 0, transactions: [] };
    }

    const newRows: Array<Omit<Transaction, 'id'>> = [];
    const addedByAccount = new Map<string, { amount: number; latestDate: string }>();

    for (const acc of savingsAccounts) {
      const payouts = computeAutomaticSavingsInterestPayouts({
        account: acc,
        transactions,
        referenceDate,
      });
      for (const p of payouts) {
        newRows.push({
          date: p.date,
          account_id: acc.id,
          ticker: 'CASH',
          type: 'interest',
          shares: 1,
          price: p.amountNok,
          currency: acc.currency,
          fx_rate: 1,
          fee: 0,
          note: p.note,
          withholding_tax_pct: null,
          withholding_tax_amount: null,
          gross_amount: null,
          is_extraordinary: false,
        });
        const prev = addedByAccount.get(acc.id);
        addedByAccount.set(acc.id, {
          amount: (prev?.amount ?? 0) + p.amountNok,
          latestDate: !prev || p.date > prev.latestDate ? p.date : prev.latestDate,
        });
      }
    }

    if (newRows.length === 0) {
      return { createdCount: 0, transactions: [] };
    }

    const allRows = [...transactions.map(stripTransactionId), ...newRows];
    await writeTransactions(allRows, baseDir);

    const updatedAccounts = accounts.map((acc) => {
      const delta = addedByAccount.get(acc.id);
      if (!delta) return acc;
      const nextCash = Math.round((acc.cash + delta.amount) * 100) / 100;
      const nextReconciled =
        !acc.last_reconciled_date || delta.latestDate > acc.last_reconciled_date
          ? delta.latestDate
          : acc.last_reconciled_date;
      return {
        ...acc,
        cash: nextCash,
        last_reconciled_date: nextReconciled,
      };
    });
    await writeAccounts(updatedAccounts, baseDir);

    const createdTxs: Transaction[] = newRows.map((row) => ({
      ...row,
      id: `${computeTransactionFingerprint(row)}#1`,
    }));

    return {
      createdCount: createdTxs.length,
      transactions: createdTxs,
    };
  })();

  savingsSyncInFlight.set(lockKey, run);
  try {
    return await run;
  } finally {
    savingsSyncInFlight.delete(lockKey);
  }
}

/**
 * #27: Atomically promotes a company's `company.yaml` and `thesis.md` from `watchlist` -> `portfolio`
 * when shares are bought or imported. Returns `true` if any file was updated.
 */
export async function promoteCompanyToPortfolioIfWatchlist(
  ticker: string,
  dir?: string
): Promise<boolean> {
  const baseDir = getActiveDir(dir);
  let safeTicker: string;
  try {
    safeTicker = sanitizeTicker(ticker);
  } catch {
    return false;
  }

  let promoted = false;
  try {
    const company = await readCompany(safeTicker, baseDir);
    if (company && company.status === 'watchlist') {
      await writeCompany({ ...company, status: 'portfolio' }, baseDir);
      promoted = true;
    }
  } catch {
    // Non-fatal if company folder does not exist yet
  }

  try {
    const thesis = await readThesis(safeTicker, baseDir);
    if (thesis && thesis.frontmatter.status === 'watchlist') {
      await writeThesis(
        safeTicker,
        { ...thesis.frontmatter, status: 'portfolio' },
        thesis.content,
        baseDir
      );
      promoted = true;
    }
  } catch {
    // Non-fatal if thesis.md does not exist
  }

  return promoted;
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

    const parseOptionalNum = (val: string | undefined): number | null => {
      if (!val || val.trim() === '') return null;
      const n = Number(val);
      return Number.isFinite(n) ? n : null;
    };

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
      withholding_tax_pct: parseOptionalNum(rowMap.withholding_tax_pct),
      withholding_tax_amount: parseOptionalNum(rowMap.withholding_tax_amount),
      gross_amount: parseOptionalNum(rowMap.gross_amount),
      is_extraordinary:
        rowMap.is_extraordinary?.toLowerCase() === 'true' ||
        rowMap.is_extraordinary === '1',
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
  const needsExtended = transactions.some(
    (tx) =>
      (tx.withholding_tax_pct !== undefined && tx.withholding_tax_pct !== null) ||
      (tx.withholding_tax_amount !== undefined && tx.withholding_tax_amount !== null) ||
      (tx.gross_amount !== undefined && tx.gross_amount !== null) ||
      Boolean(tx.is_extraordinary)
  );
  const header = needsExtended ? CSV_HEADER_EXTENDED : CSV_HEADER_BASE;
  const lines = [header, ...transactions.map((tx) => serializeTransactionRow(tx, needsExtended))];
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
    case 'interest':
      return 'Rente';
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
  bsuYearlyLimitWarning: boolean;
}> {
  const baseDir = getActiveDir(dir);
  const validated = newTransactionInputSchema.parse(input);
  const [existing, accounts] = await Promise.all([
    readTransactions(baseDir),
    readAccounts(baseDir),
  ]);

  const accountIdx = accounts.findIndex((a) => a.id === validated.account_id);
  const matchedAccount = accountIdx !== -1 ? accounts[accountIdx] : null;
  const amount =
    (validated.shares > 0 ? validated.shares : 1) * validated.price * validated.fx_rate;

  const shouldUpdateCash =
    validated.updateAccountCash !== undefined
      ? validated.updateAccountCash
      : validated.type === 'deposit' ||
        validated.type === 'withdrawal' ||
        validated.type === 'interest' ||
        (validated.type === 'opening_balance' && validated.ticker === 'CASH');

  // Strict savings account guard: never allow negative savings balance
  if (
    matchedAccount &&
    matchedAccount.category === 'savings' &&
    validated.type === 'withdrawal' &&
    shouldUpdateCash &&
    matchedAccount.cash - amount < -0.005
  ) {
    throw new ValidationError(
      `Uttak på ${Math.round(amount)} kr overstiger tilgjengelig saldo (${Math.round(
        matchedAccount.cash
      )} kr) på ${matchedAccount.name}. Sparekonto kan ikke ha negativ saldo.`
    );
  }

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
    withholding_tax_pct: validated.withholding_tax_pct ?? null,
    withholding_tax_amount: validated.withholding_tax_amount ?? null,
    gross_amount: validated.gross_amount ?? null,
    is_extraordinary: validated.is_extraordinary ?? false,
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
      withholding_tax_pct: tx.withholding_tax_pct ?? null,
      withholding_tax_amount: tx.withholding_tax_amount ?? null,
      gross_amount: tx.gross_amount ?? null,
      is_extraordinary: tx.is_extraordinary ?? false,
    })),
    newRow,
  ];
  await writeTransactions(allRows, baseDir);

  let accountCashUpdated = false;
  if (
    matchedAccount &&
    shouldUpdateCash &&
    (validated.type === 'deposit' ||
      validated.type === 'withdrawal' ||
      validated.type === 'interest' ||
      (validated.type === 'opening_balance' && validated.ticker === 'CASH'))
  ) {
    const delta = validated.type === 'withdrawal' ? -amount : amount;
    const nextCash = Math.round((matchedAccount.cash + delta) * 100) / 100;
    const updatedAcc: Account = {
      ...matchedAccount,
      cash: nextCash,
      opening_date:
        validated.type === 'opening_balance' && !matchedAccount.opening_date
          ? validated.date
          : matchedAccount.opening_date,
      last_reconciled_date:
        validated.type === 'interest' ? validated.date : matchedAccount.last_reconciled_date,
    };
    accounts[accountIdx] = updatedAcc;
    await writeAccounts(accounts, baseDir);
    accountCashUpdated = true;
  }

  // Soft BSU yearly limit warning (> 27,500 NOK in deposit calendar year)
  let bsuYearlyLimitWarning = false;
  if (
    matchedAccount &&
    matchedAccount.type.toUpperCase() === 'BSU' &&
    validated.type === 'deposit'
  ) {
    const txYear = validated.date.slice(0, 4);
    const totalYearDeposits = allRows
      .filter(
        (r) =>
          r.account_id === matchedAccount.id &&
          r.type === 'deposit' &&
          r.date.startsWith(`${txYear}-`)
      )
      .reduce((sum, r) => sum + (r.shares > 0 ? r.shares : 1) * r.price * r.fx_rate, 0);
    bsuYearlyLimitWarning = totalYearDeposits > BSU_YEARLY_LIMIT_NOK;
  }

  let thesisUpdated = false;
  const isEquityTrade =
    validated.ticker !== 'CASH' &&
    (validated.type === 'buy' ||
      validated.type === 'sell' ||
      validated.type === 'dividend' ||
      validated.type === 'opening_balance');

  // #27: Hard invariant — buying or importing shares > 0 promotes company/thesis from watchlist -> portfolio
  if (
    validated.ticker !== 'CASH' &&
    (validated.type === 'buy' || validated.type === 'opening_balance') &&
    validated.shares > 0
  ) {
    await promoteCompanyToPortfolioIfWatchlist(validated.ticker, baseDir);
  }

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
    bsuYearlyLimitWarning,
  };
}

/**
 * Strict savings-account workflow handler (`POST /api/accounts/[id]/savings-event`).
 * Prevents arbitrary balance overwrites without an auditable ledger event.
 */
export async function applySavingsEvent(
  accountId: string,
  input: SavingsEventInput,
  dir?: string
): Promise<{
  account: Account;
  transaction?: Transaction;
  savingsMetrics: SavingsAccountMetrics;
  bsuYearlyLimitWarning: boolean;
  reconciliation?: {
    expectedAccruedNok: number;
    actualInterestNok: number;
    differenceNok: number;
  };
}> {
  const baseDir = getActiveDir(dir);
  const validated = savingsEventInputSchema.parse(input);
  const accounts = await readAccounts(baseDir);
  const idx = accounts.findIndex((a) => a.id === accountId);
  if (idx === -1) {
    throw new NotFoundError(`Fant ikke konto "${accountId}".`);
  }
  const account = accounts[idx];
  if (account.category !== 'savings') {
    throw new ValidationError(`Konto "${account.name}" er ikke en sparekonto (category: savings).`);
  }

  const baseFx = {
    base: 'NOK' as const,
    rates: { NOK: 1 },
    updatedAt: new Date().toISOString(),
    source: 'fallback' as const,
    isStale: false,
  };

  if (validated.action === 'transaction') {
    if (validated.type === 'opening_balance') {
      const existingTxs = await readTransactions(baseDir);
      const hasOpening = existingTxs.some(
        (t) => t.account_id === accountId && t.type === 'opening_balance'
      );
      if (hasOpening) {
        throw new ConflictError(
          `${account.name} har allerede en åpningsbalanse. Bruk innskudd eller uttak for videre endringer.`
        );
      }
    }

    const res = await appendTransaction(
      {
        date: validated.date,
        account_id: accountId,
        ticker: 'CASH',
        type: validated.type,
        shares: 1,
        price: validated.amount,
        currency: account.currency,
        fx_rate: 1,
        fee: 0,
        note:
          validated.note ||
          (validated.type === 'deposit'
            ? `Innskudd ${account.name}`
            : validated.type === 'withdrawal'
              ? `Uttak ${account.name}`
              : `Åpningsbalanse ${account.name}`),
        updateAccountCash: true,
      },
      baseDir
    );

    const [updatedAccounts, updatedTxs] = await Promise.all([
      readAccounts(baseDir),
      readTransactions(baseDir),
    ]);
    const updatedAccount = updatedAccounts.find((a) => a.id === accountId)!;
    const savingsMetrics = computeSavingsAccountMetrics(updatedAccount, updatedTxs, baseFx);

    return {
      account: updatedAccount,
      transaction: res.transaction,
      savingsMetrics,
      bsuYearlyLimitWarning: res.bsuYearlyLimitWarning || savingsMetrics.bsuYearlyLimitWarning,
    };
  }

  if (validated.action === 'rate_change') {
    const existingHistory = [...(account.rate_history ?? [])];
    if (existingHistory.some((h) => h.effective_date === validated.effective_date)) {
      throw new ConflictError(
        `Det finnes allerede en renteendring for ${account.name} på dato ${validated.effective_date}.`
      );
    }

    existingHistory.push({
      effective_date: validated.effective_date,
      rate_pct: validated.rate_pct,
      ...(validated.note ? { note: validated.note } : {}),
    });
    existingHistory.sort((a, b) => a.effective_date.localeCompare(b.effective_date));

    const todayIso = new Date().toISOString().slice(0, 10);
    const activeEntry =
      [...existingHistory].reverse().find((e) => e.effective_date <= todayIso) ??
      existingHistory[existingHistory.length - 1];

    const updatedAccount: Account = {
      ...account,
      interest_rate_pct: activeEntry.rate_pct,
      rate_history: existingHistory,
    };
    accounts[idx] = updatedAccount;
    await writeAccounts(accounts, baseDir);

    const txs = await readTransactions(baseDir);
    const savingsMetrics = computeSavingsAccountMetrics(updatedAccount, txs, baseFx);

    return {
      account: updatedAccount,
      savingsMetrics,
      bsuYearlyLimitWarning: savingsMetrics.bsuYearlyLimitWarning,
    };
  }

  // action === 'reconcile_interest'
  const existingTxs = await readTransactions(baseDir);
  if (
    existingTxs.some(
      (t) =>
        t.account_id === accountId && t.type === 'interest' && t.date === validated.date
    )
  ) {
    throw new ConflictError(
      `Renteutbetaling for ${account.name} på dato ${validated.date} er allerede avstemt.`
    );
  }

  const refDate = new Date(`${validated.date}T12:00:00Z`);
  const beforeMetrics = computeSavingsAccountMetrics(account, existingTxs, baseFx, refDate);
  const expectedAccruedNok = beforeMetrics.accruedInterestUnreconciledNok;
  const differenceNok =
    Math.round((validated.actual_interest_nok - expectedAccruedNok) * 100) / 100;

  const res = await appendTransaction(
    {
      date: validated.date,
      account_id: accountId,
      ticker: 'CASH',
      type: 'interest',
      shares: 1,
      price: validated.actual_interest_nok,
      currency: account.currency,
      fx_rate: 1,
      fee: 0,
      note:
        validated.note ||
        `Renteavstemming ${account.name} (beregnet ${expectedAccruedNok.toFixed(
          2
        )} kr, faktisk ${validated.actual_interest_nok.toFixed(2)} kr)`,
      updateAccountCash: true,
    },
    baseDir
  );

  const [updatedAccounts, updatedTxs] = await Promise.all([
    readAccounts(baseDir),
    readTransactions(baseDir),
  ]);
  const updatedAccount = updatedAccounts.find((a) => a.id === accountId)!;
  const savingsMetrics = computeSavingsAccountMetrics(updatedAccount, updatedTxs, baseFx, refDate);

  return {
    account: updatedAccount,
    transaction: res.transaction,
    savingsMetrics,
    bsuYearlyLimitWarning: savingsMetrics.bsuYearlyLimitWarning,
    reconciliation: {
      expectedAccruedNok,
      actualInterestNok: validated.actual_interest_nok,
      differenceNok,
    },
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
  const doc: ThesisDocument = {
    frontmatter,
    content,
    sections: parseThesisSections(content),
  };
  doc.structured = splitThesisMarkdown(doc);
  return doc;
}

export function formatThesisFileContent(
  ticker: string,
  frontmatter: ThesisFrontmatter,
  content: string
): { markdown: string; validatedFm: ThesisFrontmatter; cleanBody: string } {
  const safeTicker = sanitizeTicker(ticker);
  const validatedFm = thesisFrontmatterSchema.parse({
    ...frontmatter,
    ticker: safeTicker,
  });
  const yamlBlock = dumpYaml(validatedFm).trimEnd();
  const cleanBody = restoreRelativeThesisAssetUrls(content.trim(), safeTicker);
  const markdown = `---\n${yamlBlock}\n---\n\n${cleanBody}\n`;
  return { markdown, validatedFm, cleanBody };
}

export async function writeThesis(
  ticker: string,
  frontmatter: ThesisFrontmatter,
  content: string,
  dir?: string
): Promise<ThesisDocument> {
  const baseDir = getActiveDir(dir);
  const safeTicker = sanitizeTicker(ticker);
  const { markdown, validatedFm, cleanBody } = formatThesisFileContent(
    safeTicker,
    frontmatter,
    content
  );
  const filePath = assertSafeSubpath(baseDir, 'companies', safeTicker, 'thesis.md');

  await writeFileAtomic(filePath, markdown);

  const doc: ThesisDocument = {
    frontmatter: validatedFm,
    content: cleanBody,
    sections: parseThesisSections(cleanBody),
  };
  doc.structured = splitThesisMarkdown(doc);
  return doc;
}

function sanitizeBackupCompanyName(companyName: string): string {
  const cleaned = companyName
    .trim()
    .replace(/[\\/:*?"<>|\0]+/g, ' ')
    .replace(/\.\.+/g, ' ')
    .replace(/[^A-Za-z0-9ÆØÅæøå._ -]+/g, ' ')
    .replace(/\s+/g, '_')
    .replace(/^[._-]+|[._-]+$/g, '')
    .slice(0, 60);
  return cleaned || 'Selskap';
}

/**
 * Mirrors a saved `thesis.md` atomically to `THESIS_BACKUP_DIR` (e.g. a local Google Drive / iCloud folder)
 * as `<TICKER>_<SanitizedCompanyName>.md`. Strictly writes `.md` only (never touches `.gdoc` files),
 * prevents path traversal, and is best-effort (never fails primary save if backup disk is unavailable).
 */
export async function mirrorThesisToBackupDir(
  ticker: string,
  companyName: string,
  fullMarkdownContent: string,
  backupDirOverride?: string
): Promise<{ mirrored: boolean; path?: string; error?: string }> {
  const rawBackupDir = (backupDirOverride ?? process.env.THESIS_BACKUP_DIR ?? '').trim();
  if (!rawBackupDir) {
    return { mirrored: false };
  }

  try {
    const safeTicker = sanitizeTicker(ticker);
    const safeCompany = sanitizeBackupCompanyName(companyName);
    const filename = `${safeTicker}_${safeCompany}.md`;
    const resolvedBackupDir = path.resolve(rawBackupDir);
    const targetPath = assertSafeSubpath(resolvedBackupDir, filename);

    await writeFileAtomic(targetPath, fullMarkdownContent);
    return { mirrored: true, path: targetPath };
  } catch (err) {
    return {
      mirrored: false,
      error: err instanceof Error ? err.message : 'Kunne ikke speile tese til backup-mappe.',
    };
  }
}

export async function readThesisMeta(
  ticker: string,
  dir?: string
): Promise<ThesisMetaInfo | null> {
  const baseDir = getActiveDir(dir);
  const safeTicker = sanitizeTicker(ticker);
  const filePath = assertSafeSubpath(baseDir, 'companies', safeTicker, 'thesis.md');
  if (!(await fileExists(filePath))) {
    return null;
  }
  const [stat, raw] = await Promise.all([fs.stat(filePath), fs.readFile(filePath, 'utf8')]);
  const hash = crypto.createHash('sha256').update(raw).digest('hex').slice(0, 16);
  let lastUpdated = '';
  try {
    const parsed = matter(raw);
    const normalized = normalizeYamlDates(parsed.data) as Record<string, unknown>;
    if (typeof normalized.last_updated === 'string') {
      lastUpdated = normalized.last_updated;
    }
  } catch {
    lastUpdated = '';
  }
  return {
    mtimeMs: Math.round(stat.mtimeMs),
    hash,
    lastUpdated,
  };
}

export async function appendDecisionLogBullet(
  ticker: string,
  bulletLine: string,
  dateIso?: string,
  dir?: string
): Promise<ThesisDocument | null> {
  const baseDir = getActiveDir(dir);
  const safeTicker = sanitizeTicker(ticker);
  const existing = await readThesis(safeTicker, baseDir);
  if (!existing) return null;

  const formattedBullet = bulletLine.trim().startsWith('-')
    ? bulletLine.trim()
    : `- ${bulletLine.trim()}`;
  const updatedContent = insertBulletUnderHeading(
    existing.content,
    '## Beslutningslogg',
    formattedBullet
  );
  const targetDate = dateIso ?? new Date().toISOString().slice(0, 10);
  return writeThesis(
    safeTicker,
    {
      ...existing.frontmatter,
      last_updated:
        targetDate > existing.frontmatter.last_updated
          ? targetDate
          : existing.frontmatter.last_updated,
    },
    updatedContent,
    baseDir
  );
}

// ============================================================================
// Company Assets (companies/<TICKER>/assets/) — Strict Path Safety
// ============================================================================

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB

const IMAGE_CONTENT_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

export async function saveCompanyAsset(params: {
  ticker: string;
  originalName: string;
  bytes: Buffer;
  dir?: string;
}): Promise<{ filename: string; markdownPath: string; url: string }> {
  const baseDir = getActiveDir(params.dir);
  const safeTicker = sanitizeTicker(params.ticker);
  const company = await readCompany(safeTicker, baseDir);
  if (!company) {
    throw new NotFoundError(`Fant ikke selskap ${safeTicker}`);
  }
  if (params.bytes.byteLength === 0) {
    throw new ValidationError('Bildefilen er tom.');
  }
  if (params.bytes.byteLength > MAX_IMAGE_BYTES) {
    throw new ValidationError('Bildefilen overskrider maksgrensen på 10 MB.');
  }

  const { filename } = buildSafeUploadedFilename(params.originalName, ALLOWED_IMAGE_EXTENSIONS);
  const targetPath = assertSafeSubpath(baseDir, 'companies', safeTicker, 'assets', filename);
  await fs.mkdir(path.dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmpPath, params.bytes);
  await fs.rename(tmpPath, targetPath);

  return {
    filename,
    markdownPath: `./assets/${filename}`,
    url: `/api/companies/${encodeURIComponent(safeTicker)}/assets/${encodeURIComponent(filename)}`,
  };
}

export async function readCompanyAsset(
  ticker: string,
  filename: string,
  dir?: string
): Promise<{ bytes: Buffer; contentType: string; filename: string } | null> {
  const baseDir = getActiveDir(dir);
  const safeTicker = sanitizeTicker(ticker);
  const { filename: safeName, ext } = validateSafeFilenameWithExtension(
    filename,
    ALLOWED_IMAGE_EXTENSIONS
  );
  const filePath = assertSafeSubpath(baseDir, 'companies', safeTicker, 'assets', safeName);
  if (!(await fileExists(filePath))) {
    return null;
  }
  const bytes = await fs.readFile(filePath);
  return {
    bytes,
    contentType: IMAGE_CONTENT_TYPES[ext] ?? 'application/octet-stream',
    filename: safeName,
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
// Valuation History (valuation-history.yaml)
// ============================================================================

export async function readValuationHistory(
  ticker: string,
  dir?: string
): Promise<ValuationHistoryEntry[]> {
  const baseDir = getActiveDir(dir);
  const safeTicker = sanitizeTicker(ticker);
  const filePath = assertSafeSubpath(baseDir, 'companies', safeTicker, 'valuation-history.yaml');
  if (!(await fileExists(filePath))) {
    return [];
  }
  const raw = await fs.readFile(filePath, 'utf8');
  const loaded = normalizeYamlDates(yamlLoad(raw));
  if (!loaded) return [];
  const parsed = valuationHistoryFileSchema.parse(loaded);
  return [...parsed.entries].sort((a, b) => b.date.localeCompare(a.date));
}

export async function appendValuationHistoryEntry(
  ticker: string,
  entry: ValuationHistoryEntry,
  dir?: string
): Promise<ValuationHistoryEntry[]> {
  const baseDir = getActiveDir(dir);
  const safeTicker = sanitizeTicker(ticker);
  const existing = await readValuationHistory(safeTicker, baseDir);
  const nextEntries = [entry, ...existing];
  const validated = valuationHistoryFileSchema.parse({
    ticker: safeTicker,
    entries: nextEntries,
  });
  const filePath = assertSafeSubpath(baseDir, 'companies', safeTicker, 'valuation-history.yaml');
  await writeFileAtomic(filePath, dumpYaml(validated));
  return validated.entries;
}

// ============================================================================
// Company Dividends Config (dividends.yaml)
// ============================================================================

export async function readDividendsConfig(
  ticker: string,
  dir?: string
): Promise<CompanyDividendsConfig | null> {
  const baseDir = getActiveDir(dir);
  const safeTicker = sanitizeTicker(ticker);
  const filePath = assertSafeSubpath(baseDir, 'companies', safeTicker, 'dividends.yaml');
  if (!(await fileExists(filePath))) {
    return null;
  }
  const raw = await fs.readFile(filePath, 'utf8');
  const loaded = normalizeYamlDates(yamlLoad(raw));
  if (!loaded) return null;
  return companyDividendsConfigSchema.parse(loaded);
}

export async function writeDividendsConfig(
  config: CompanyDividendsConfig,
  dir?: string
): Promise<CompanyDividendsConfig> {
  const baseDir = getActiveDir(dir);
  const validated = companyDividendsConfigSchema.parse(config);
  const safeTicker = sanitizeTicker(validated.ticker);
  const filePath = assertSafeSubpath(baseDir, 'companies', safeTicker, 'dividends.yaml');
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
      documents: validated.documents !== undefined ? validated.documents : prev.documents ?? [],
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
      documents: validated.documents ?? [],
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
// Quarter Report Files (companies/<TICKER>/quarters/files/) — Strict Path Safety
// ============================================================================

export const MAX_QUARTER_FILE_BYTES = 25 * 1024 * 1024; // 25 MB

const QUARTER_FILE_CONTENT_TYPES: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

const DEFAULT_DOC_LABELS: Record<QuarterDocumentType, string> = {
  report: 'Kvartalsrapport',
  presentation: 'Presentasjon',
  transcript: 'Transcript',
  webcast: 'Webcast',
};

export async function saveQuarterDocumentFile(params: {
  ticker: string;
  period: string;
  type: QuarterDocumentType;
  label?: string;
  sourceUrl?: string;
  originalName: string;
  bytes: Buffer;
  dir?: string;
}): Promise<{
  filename: string;
  url: string;
  document: QuarterDocument;
  metrics: CompanyQuartersFile;
}> {
  const baseDir = getActiveDir(params.dir);
  const safeTicker = sanitizeTicker(params.ticker);
  const safePeriod = sanitizePeriod(params.period);
  const company = await readCompany(safeTicker, baseDir);
  if (!company) {
    throw new NotFoundError(`Fant ikke selskap ${safeTicker}`);
  }
  if (params.bytes.byteLength === 0) {
    throw new ValidationError('Dokumentfilen er tom.');
  }
  if (params.bytes.byteLength > MAX_QUARTER_FILE_BYTES) {
    throw new ValidationError('Dokumentfilen overskrider maksgrensen på 25 MB.');
  }

  const { filename } = buildSafeUploadedFilename(
    params.originalName,
    ALLOWED_QUARTER_FILE_EXTENSIONS,
    `${safePeriod}-${params.type}`
  );
  const targetPath = assertSafeSubpath(
    baseDir,
    'companies',
    safeTicker,
    'quarters',
    'files',
    filename
  );
  await fs.mkdir(path.dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmpPath, params.bytes);
  await fs.rename(tmpPath, targetPath);

  const todayIso = new Date().toISOString().slice(0, 10);
  const newDoc: QuarterDocument = {
    type: params.type,
    label: params.label?.trim() || `${DEFAULT_DOC_LABELS[params.type]} ${safePeriod}`,
    local_file: filename,
    source_url: params.sourceUrl?.trim() || null,
    downloaded_at: todayIso,
  };

  const existingMetrics =
    (await readQuartersMetrics(safeTicker, baseDir)) ?? {
      ticker: safeTicker,
      currency: company.currency,
      custom_kpis: [],
      quarters: [],
    };
  const existingQuarter = existingMetrics.quarters.find((q) => q.period === safePeriod);
  const prevDocs = existingQuarter?.documents ?? [];
  const nextDocs = [
    ...prevDocs.filter((d) => d.local_file !== filename),
    newDoc,
  ];

  const { metrics } = await upsertQuarter(
    safeTicker,
    {
      period: safePeriod,
      documents: nextDocs,
    },
    baseDir
  );

  return {
    filename,
    url: `/api/companies/${encodeURIComponent(safeTicker)}/quarters/files/${encodeURIComponent(
      filename
    )}`,
    document: newDoc,
    metrics,
  };
}

export async function readQuarterDocumentFile(
  ticker: string,
  filename: string,
  dir?: string
): Promise<{ bytes: Buffer; contentType: string; filename: string } | null> {
  const baseDir = getActiveDir(dir);
  const safeTicker = sanitizeTicker(ticker);
  const { filename: safeName, ext } = validateSafeFilenameWithExtension(
    filename,
    ALLOWED_QUARTER_FILE_EXTENSIONS
  );
  const filePath = assertSafeSubpath(
    baseDir,
    'companies',
    safeTicker,
    'quarters',
    'files',
    safeName
  );
  if (!(await fileExists(filePath))) {
    return null;
  }
  const bytes = await fs.readFile(filePath);
  return {
    bytes,
    contentType: QUARTER_FILE_CONTENT_TYPES[ext] ?? 'application/octet-stream',
    filename: safeName,
  };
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
    asset_type: validated.asset_type ?? 'equity',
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

${buildRequiredThesisQuestionsTemplate()}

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
    is_evaluated: false,
    current_price_override: price,
    buy_below: null,
    sell_above: null,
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

  const dividendsConfig: CompanyDividendsConfig = {
    ticker: safeTicker,
    currency: validated.currency,
    withholding_tax_pct: null,
    frequency: null,
    frequency_source: 'auto',
    annual_ordinary_dps_override: null,
    next_ex_date_override: null,
    next_pay_date_override: null,
    next_dps_override: null,
    events_override: [],
  };

  const company = await writeCompany(companyConfig, baseDir);
  const thesis = await writeThesis(safeTicker, thesisFrontmatter, thesisBody, baseDir);
  const valuation = await writeValuation(valuationConfig, baseDir);
  const quarters = await writeQuartersMetrics(quartersFile, baseDir);
  const dividends = await writeDividendsConfig(dividendsConfig, baseDir);

  return { company, thesis, valuation, quarters, dividends };
}

// ============================================================================
// Delete Company & Rename Ticker (#11) — Path-Safe & Atomic
// ============================================================================

export async function deleteCompany(
  ticker: string,
  options: { deleteTransactions?: boolean } = {},
  dir?: string
): Promise<{ deletedTicker: string; deletedTransactionsCount: number }> {
  const baseDir = getActiveDir(dir);
  const safeTicker = sanitizeTicker(ticker);
  const existing = await readCompany(safeTicker, baseDir);
  if (!existing) {
    throw new NotFoundError(`Fant ikke selskap med ticker "${safeTicker}".`);
  }

  const companyDir = assertSafeSubpath(baseDir, 'companies', safeTicker);
  await fs.rm(companyDir, { recursive: true, force: true });

  let deletedTransactionsCount = 0;
  if (options.deleteTransactions) {
    const txs = await readTransactions(baseDir);
    const remaining: Array<Omit<Transaction, 'id'>> = [];
    for (const tx of txs) {
      if (tx.ticker.toUpperCase() === safeTicker) {
        deletedTransactionsCount += 1;
        continue;
      }
      remaining.push({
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
        withholding_tax_pct: tx.withholding_tax_pct ?? null,
        withholding_tax_amount: tx.withholding_tax_amount ?? null,
        gross_amount: tx.gross_amount ?? null,
        is_extraordinary: tx.is_extraordinary ?? false,
      });
    }
    if (deletedTransactionsCount > 0) {
      await writeTransactions(remaining, baseDir);
    }
  }

  return {
    deletedTicker: safeTicker,
    deletedTransactionsCount,
  };
}

export async function renameCompanyTicker(
  oldTicker: string,
  newTicker: string,
  dir?: string
): Promise<{
  oldTicker: string;
  newTicker: string;
  company: CompanyConfig;
  updatedTransactionsCount: number;
}> {
  const baseDir = getActiveDir(dir);
  const safeOld = sanitizeTicker(oldTicker);
  const safeNew = sanitizeTicker(newTicker);

  if (safeOld === safeNew) {
    throw new ValidationError('Ny ticker må være forskjellig fra eksisterende ticker.');
  }

  const existingOld = await readCompany(safeOld, baseDir);
  if (!existingOld) {
    throw new NotFoundError(`Fant ikke selskap med ticker "${safeOld}".`);
  }

  const existingNew = await readCompany(safeNew, baseDir);
  if (existingNew) {
    throw new ConflictError(`Selskapet "${safeNew}" finnes allerede.`);
  }

  const oldDir = assertSafeSubpath(baseDir, 'companies', safeOld);
  const newDir = assertSafeSubpath(baseDir, 'companies', safeNew);

  if (await fileExists(newDir)) {
    throw new ConflictError(`Mappen for "${safeNew}" finnes allerede.`);
  }

  // 1. Atomically rename company directory
  await fs.rename(oldDir, newDir);

  // 2. Update company.yaml
  const nextCompany: CompanyConfig = {
    ...existingOld,
    ticker: safeNew,
    newsweb_issuer: safeNew.endsWith('.OL') ? safeNew.replace(/\.OL$/, '') : '',
  };
  const savedCompany = await writeCompany(nextCompany, baseDir);

  // 3. Update thesis.md
  const thesis = await readThesis(safeNew, baseDir).catch(() => null);
  if (thesis) {
    const escapedOld = safeOld.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const updatedContent = thesis.content.replace(
      new RegExp(`\\(${escapedOld}\\)`, 'g'),
      `(${safeNew})`
    );
    await writeThesis(
      safeNew,
      {
        ...thesis.frontmatter,
        ticker: safeNew,
      },
      updatedContent,
      baseDir
    );
  }

  // 4. Update valuation.yaml
  const valPath = assertSafeSubpath(baseDir, 'companies', safeNew, 'valuation.yaml');
  if (await fileExists(valPath)) {
    const rawVal = await fs.readFile(valPath, 'utf8');
    const loadedVal = normalizeYamlDates(yamlLoad(rawVal)) as Record<string, unknown>;
    const updatedVal = valuationConfigSchema.parse({
      ...loadedVal,
      ticker: safeNew,
    });
    await writeValuation(updatedVal, baseDir);
  }

  // 5. Update valuation-history.yaml
  const valHistPath = assertSafeSubpath(baseDir, 'companies', safeNew, 'valuation-history.yaml');
  if (await fileExists(valHistPath)) {
    const rawHist = await fs.readFile(valHistPath, 'utf8');
    const loadedHist = normalizeYamlDates(yamlLoad(rawHist)) as {
      ticker?: string;
      entries?: Array<{ snapshot?: Record<string, unknown> } & Record<string, unknown>>;
    };
    const updatedEntries = (loadedHist.entries ?? []).map((entry) => ({
      ...entry,
      snapshot: entry.snapshot ? { ...entry.snapshot, ticker: safeNew } : entry.snapshot,
    }));
    const validatedHist = valuationHistoryFileSchema.parse({
      ticker: safeNew,
      entries: updatedEntries,
    });
    await writeFileAtomic(valHistPath, dumpYaml(validatedHist));
  }

  // 6. Update dividends.yaml
  const divPath = assertSafeSubpath(baseDir, 'companies', safeNew, 'dividends.yaml');
  if (await fileExists(divPath)) {
    const rawDiv = await fs.readFile(divPath, 'utf8');
    const loadedDiv = normalizeYamlDates(yamlLoad(rawDiv)) as Record<string, unknown>;
    const validatedDiv = companyDividendsConfigSchema.parse({
      ...loadedDiv,
      ticker: safeNew,
    });
    await writeDividendsConfig(validatedDiv, baseDir);
  }

  // 7. Update quarters/metrics.yaml and quarters/*.md
  const metricsPath = assertSafeSubpath(baseDir, 'companies', safeNew, 'quarters', 'metrics.yaml');
  if (await fileExists(metricsPath)) {
    const rawMetrics = await fs.readFile(metricsPath, 'utf8');
    const loadedMetrics = normalizeYamlDates(yamlLoad(rawMetrics)) as Record<string, unknown>;
    const validatedMetrics = companyQuartersFileSchema.parse({
      ...loadedMetrics,
      ticker: safeNew,
    });
    await writeQuartersMetrics(validatedMetrics, baseDir);
  }

  const quartersDir = assertSafeSubpath(baseDir, 'companies', safeNew, 'quarters');
  if (await fileExists(quartersDir)) {
    const entries = await fs.readdir(quartersDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.md')) continue;
      const period = entry.name.slice(0, -3);
      try {
        const note = await readQuarterNote(safeNew, period, baseDir);
        if (note) {
          await writeQuarterNote(
            safeNew,
            {
              frontmatter: { ...note.frontmatter, ticker: safeNew },
              content: note.content,
            },
            baseDir
          );
        }
      } catch {
        // Ignore non-conforming markdown files
      }
    }
  }

  // 8. Rewrite matching transactions in transactions.csv atomically
  let updatedTransactionsCount = 0;
  const txs = await readTransactions(baseDir);
  const rewritten: Array<Omit<Transaction, 'id'>> = txs.map((tx) => {
    const matched = tx.ticker.toUpperCase() === safeOld;
    if (matched) updatedTransactionsCount += 1;
    return {
      date: tx.date,
      account_id: tx.account_id,
      ticker: matched ? safeNew : tx.ticker,
      type: tx.type,
      shares: tx.shares,
      price: tx.price,
      currency: tx.currency,
      fx_rate: tx.fx_rate,
      fee: tx.fee,
      note: tx.note,
      withholding_tax_pct: tx.withholding_tax_pct ?? null,
      withholding_tax_amount: tx.withholding_tax_amount ?? null,
      gross_amount: tx.gross_amount ?? null,
      is_extraordinary: tx.is_extraordinary ?? false,
    };
  });
  if (updatedTransactionsCount > 0) {
    await writeTransactions(rewritten, baseDir);
  }

  return {
    oldTicker: safeOld,
    newTicker: safeNew,
    company: savedCompany,
    updatedTransactionsCount,
  };
}
