import { computeTransactionFingerprint, parseCsvLine } from './storage';
import type {
  Account,
  AssetType,
  CompanyConfig,
  NordnetImportPreview,
  NordnetParseError,
  ParsedNordnetRow,
  SkippedNordnetRow,
  Transaction,
  TransactionType,
} from './types';

export interface ParseNordnetOptions {
  accounts: Account[];
  companies?: CompanyConfig[];
  existingTransactions: Transaction[];
  defaultAccountId?: string;
  openingBalanceDate?: string;
  accountMapping?: Record<string, string>;
}

/**
 * Decodes raw CSV bytes or text with automatic UTF-16LE / UTF-16BE / UTF-8 BOM / Latin-1 handling.
 */
export function decodeNordnetCsvInput(input: string | Buffer | Uint8Array): {
  text: string;
  encoding: 'utf-8' | 'utf-16le' | 'utf-16be' | 'latin1';
} {
  if (typeof input === 'string') {
    return {
      text: input.replace(/^\uFEFF/, ''),
      encoding: 'utf-8',
    };
  }

  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input);

  // UTF-16LE BOM: FF FE
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return {
      text: buf.subarray(2).toString('utf16le').replace(/^\uFEFF/, ''),
      encoding: 'utf-16le',
    };
  }

  // UTF-16BE BOM: FE FF
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    const swapped = Buffer.allocUnsafe(buf.length - 2);
    for (let i = 2; i + 1 < buf.length; i += 2) {
      swapped[i - 2] = buf[i + 1];
      swapped[i - 1] = buf[i];
    }
    return {
      text: swapped.toString('utf16le').replace(/^\uFEFF/, ''),
      encoding: 'utf-16be',
    };
  }

  // Heuristic UTF-16LE without BOM (null bytes on odd positions)
  if (buf.length >= 8 && buf[1] === 0x00 && buf[3] === 0x00 && buf[5] === 0x00) {
    return {
      text: buf.toString('utf16le').replace(/^\uFEFF/, ''),
      encoding: 'utf-16le',
    };
  }

  // Heuristic UTF-16BE without BOM (null bytes on even positions)
  if (buf.length >= 8 && buf[0] === 0x00 && buf[2] === 0x00 && buf[4] === 0x00) {
    const swapped = Buffer.allocUnsafe(buf.length);
    for (let i = 0; i + 1 < buf.length; i += 2) {
      swapped[i] = buf[i + 1];
      swapped[i + 1] = buf[i];
    }
    return {
      text: swapped.toString('utf16le').replace(/^\uFEFF/, ''),
      encoding: 'utf-16be',
    };
  }

  // UTF-8 BOM: EF BB BF
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return {
      text: buf.subarray(3).toString('utf8'),
      encoding: 'utf-8',
    };
  }

  const utf8Text = buf.toString('utf8').replace(/^\uFEFF/, '');
  // If UTF-8 produced replacement characters, fall back to Latin-1 (Windows-1252 compatible for ø/æ/å)
  if (utf8Text.includes('\uFFFD')) {
    return {
      text: buf.toString('latin1').replace(/^\uFEFF/, ''),
      encoding: 'latin1',
    };
  }

  return {
    text: utf8Text,
    encoding: 'utf-8',
  };
}

/**
 * Parses Norwegian/Nordic formatted numbers such as "12 345,67", "1.234,56", "-259,40", "442.50".
 */
export function parseNorwegianNumber(raw: string | undefined | null): number {
  if (!raw) return 0;
  let cleaned = raw
    .trim()
    .replace(/[\s\u00A0\u202F']/g, '')
    .replace(/\u2212/g, '-');

  if (!cleaned || cleaned === '-') return 0;

  const hasComma = cleaned.includes(',');
  const hasDot = cleaned.includes('.');

  if (hasComma && hasDot) {
    if (cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')) {
      // European format: 1.234.567,89
      cleaned = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      // US format: 1,234,567.89
      cleaned = cleaned.replace(/,/g, '');
    }
  } else if (hasComma) {
    const commaCount = (cleaned.match(/,/g) ?? []).length;
    if (commaCount >= 2) {
      // Multiple comma thousands: 1,234,567
      cleaned = cleaned.replace(/,/g, '');
    } else {
      cleaned = cleaned.replace(',', '.');
    }
  } else if (hasDot) {
    const dotCount = (cleaned.match(/\./g) ?? []).length;
    if (dotCount >= 2) {
      // Multiple dot thousands without decimal comma: 1.234.567 -> 1234567
      cleaned = cleaned.replace(/\./g, '');
    }
  }

  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : 0;
}

function normalizeDate(raw: string): string | null {
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return trimmed;
  }
  // DD.MM.YYYY or DD/MM/YYYY
  const dmy = trimmed.match(/^(\d{2})[./-](\d{2})[./-](\d{4})$/);
  if (dmy) {
    return `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
  }
  // YYYY/MM/DD
  const ymd = trimmed.match(/^(\d{4})[./](\d{2})[./](\d{2})$/);
  if (ymd) {
    return `${ymd[1]}-${ymd[2]}-${ymd[3]}`;
  }
  return null;
}

function detectDelimiter(headerLine: string): string {
  const counts: Array<{ delim: string; count: number }> = [
    { delim: ';', count: (headerLine.match(/;/g) ?? []).length },
    { delim: '\t', count: (headerLine.match(/\t/g) ?? []).length },
    { delim: ',', count: (headerLine.match(/,/g) ?? []).length },
  ];
  counts.sort((a, b) => b.count - a.count);
  return counts[0].count > 0 ? counts[0].delim : ';';
}

function mapTransactionType(rawType: string): TransactionType | 'skip' | null {
  const normalized = rawType.trim().toUpperCase();
  if (!normalized) return null;

  if (
    normalized === 'KJØPT' ||
    normalized === 'KJØP' ||
    normalized === 'KÖPT' ||
    normalized === 'BUY' ||
    normalized.startsWith('KJØP') ||
    normalized.startsWith('TEGNING')
  ) {
    return 'buy';
  }
  if (
    normalized === 'SOLGT' ||
    normalized === 'SALG' ||
    normalized === 'SÅLT' ||
    normalized === 'SELL' ||
    normalized.startsWith('SALG') ||
    normalized.startsWith('INNLØSNING')
  ) {
    return 'sell';
  }
  if (
    normalized.includes('UTBYTTE') ||
    normalized.includes('UTDELNING') ||
    normalized === 'DIVIDEND'
  ) {
    return 'dividend';
  }
  if (
    normalized.includes('INNSKUDD') ||
    normalized.includes('INSÄTTNING') ||
    normalized === 'DEPOSIT' ||
    normalized.includes('OVERFØRING INN')
  ) {
    return 'deposit';
  }
  if (
    normalized.includes('UTTAK') ||
    normalized.includes('UTTAG') ||
    normalized === 'WITHDRAWAL' ||
    normalized.includes('OVERFØRING UT')
  ) {
    return 'withdrawal';
  }
  if (normalized === 'ÅPNINGSBALANSE' || normalized === 'OPENING_BALANCE') {
    return 'opening_balance';
  }

  // Standard Nordnet non-trade bookkeeping entries that should be skipped gracefully
  if (
    normalized.includes('SKATT') ||
    normalized.includes('VALUTAVEKSLING') ||
    normalized.includes('RENTE') ||
    normalized.includes('GEBYR') ||
    normalized.includes('AVGIFT') ||
    normalized.includes('KORREKSJON') ||
    normalized.includes('SPLITT')
  ) {
    return 'skip';
  }

  return null;
}

function resolveAccountId(
  rawAccount: string,
  accounts: Account[],
  accountMapping?: Record<string, string>,
  defaultAccountId?: string
): string {
  const trimmed = rawAccount.trim();
  if (accountMapping && trimmed && accountMapping[trimmed]) {
    return accountMapping[trimmed];
  }

  const lower = trimmed.toLowerCase();

  // 1. Exact ID or name match
  const exact = accounts.find(
    (acc) => acc.id.toLowerCase() === lower || acc.name.toLowerCase() === lower
  );
  if (exact) return exact.id;

  // 2. Nordnet account type detection (ASK / AF / IKZ / BSU)
  const detectType = (): string | null => {
    if (lower.includes('ask') || lower.includes('aksjesparekonto')) return 'ASK';
    if (lower.includes('ikz') || lower.includes('investeringskonto') || lower.includes('zero'))
      return 'IKZ';
    if (lower.includes('af') || lower.includes('aksje- og fondskonto') || lower.includes('aksje og fond'))
      return 'AF';
    if (lower.includes('bsu')) return 'BSU';
    if (lower.includes('høyrente') || lower.includes('sparekonto') || lower.includes('savings'))
      return 'SAVINGS';
    return null;
  };

  const detectedType = detectType();
  if (detectedType) {
    const byType = accounts.find((acc) => acc.type.toUpperCase() === detectedType);
    if (byType) return byType.id;
  }

  // 3. Default account or first investment account
  if (defaultAccountId) return defaultAccountId;
  const firstInvestment = accounts.find((acc) => acc.category === 'investment');
  if (firstInvestment) return firstInvestment.id;
  if (accounts.length > 0) return accounts[0].id;

  return trimmed ? trimmed.toLowerCase().replace(/[^a-z0-9-]+/g, '-') : 'nordnet-ask';
}

const US_MARKET_REGEX = /\b(NYSE|NASDAQ|AMEX|ARCA|BATS|NEW YORK STOCK EXCHANGE|US|USA|NMS|NGM|NYQ|NCM|PCX)\b/i;
const OSLO_MARKET_REGEX = /\b(OSE|OSL|XOSL|OSLO|OSLO BØRS|OSLO BORS|NO)\b/i;
const STOCKHOLM_MARKET_REGEX = /\b(STO|OSTO|XSTO|OMX\s*STO|NASDAQ\s*STO|STOCKHOLM|SE)\b/i;
const COPENHAGEN_MARKET_REGEX = /\b(CPH|XCSE|COPENHAGEN|KØBENHAVN|DK)\b/i;
const HELSINKI_MARKET_REGEX = /\b(HEL|XHEL|HELSINKI|FI)\b/i;
const CANADA_MARKET_REGEX = /\b(TSX|TOR|XTSE|TORONTO|CA)\b/i;
const GERMANY_MARKET_REGEX = /\b(XETRA|ETR|XETR|FRA|FRANKFURT|DE)\b/i;
const AMSTERDAM_MARKET_REGEX = /\b(AMS|XAMS|AMSTERDAM|NL)\b/i;
const LONDON_MARKET_REGEX = /\b(LSE|LON|XLON|LONDON|GB)\b/i;
const FUND_NAME_REGEX = /\b(indeks|index|fond|fund|ucits|etf)\b/i;

export function isLikelyFundOrEtf(rawSecurity: string, isin: string, market = ''): boolean {
  const upperIsin = isin.trim().toUpperCase();
  const cleanMarket = market.trim();
  if (upperIsin.startsWith('IE') || upperIsin.startsWith('LU')) {
    return true;
  }
  if (FUND_NAME_REGEX.test(rawSecurity)) {
    return true;
  }
  if (!cleanMarket && upperIsin.length === 12 && !upperIsin.startsWith('US')) {
    return FUND_NAME_REGEX.test(rawSecurity);
  }
  return false;
}

function isCompanyCompatibleWithRow(
  company: CompanyConfig,
  upperIsin: string,
  rowCurrency: string
): boolean {
  const normRowCur =
    rowCurrency === 'GBP' || rowCurrency === 'GBX' ? 'GBP' : rowCurrency.toUpperCase();
  const compCur = company.currency.trim().toUpperCase();

  // Currency mismatch (e.g. BATS.L in GBP vs BTI ADR in USD) -> NEVER merge/collide!
  if (normRowCur && compCur && compCur !== normRowCur) {
    return false;
  }

  // ISIN country prefix check against suffixed vs bare US listings
  if (/^[A-Z]{2}[A-Z0-9]{10}$/.test(upperIsin)) {
    const isinCountry = upperIsin.slice(0, 2);
    const compTicker = company.ticker.toUpperCase();
    const hasDotSuffix = compTicker.includes('.');

    if (isinCountry === 'US' && hasDotSuffix) {
      return false;
    }
    if (isinCountry === 'NO' && !compTicker.endsWith('.OL')) {
      return false;
    }
    if (isinCountry === 'SE' && !compTicker.endsWith('.ST')) {
      return false;
    }
    if (isinCountry === 'DK' && !compTicker.endsWith('.CO')) {
      return false;
    }
    if (isinCountry === 'GB' && compCur === 'GBP' && !compTicker.endsWith('.L')) {
      return false;
    }
  }

  return true;
}

function resolveTicker(
  rawSecurity: string,
  isin: string,
  currency: string,
  txType: TransactionType,
  companies: CompanyConfig[],
  market = ''
): string {
  if (txType === 'deposit' || txType === 'withdrawal') {
    return 'CASH';
  }

  const cleanSec = rawSecurity.trim();
  const upperSec = cleanSec.toUpperCase();
  const upperIsin = isin.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const cleanMarket = market.trim();

  if (!cleanSec) {
    return upperIsin || 'UNKNOWN';
  }

  // 1. Direct match against existing companies — STRICTLY guarded against cross-currency / cross-ISIN collisions (e.g. BATS.L vs BTI)
  const direct = companies.find((c) => {
    if (!isCompanyCompatibleWithRow(c, upperIsin, currency)) {
      return false;
    }
    return (
      c.ticker.toUpperCase() === upperSec ||
      (c.newsweb_issuer && c.newsweb_issuer.toUpperCase() === upperSec) ||
      c.name.toUpperCase() === upperSec ||
      c.name.toUpperCase().startsWith(`${upperSec} `)
    );
  });
  if (direct) {
    return direct.ticker.toUpperCase();
  }

  // 2. If it already has an exchange suffix (e.g. EQNR.OL, EVO.ST, 0P0001K6NJ.IR)
  if (/^[A-Z0-9-]+\.[A-Z]{1,4}$/.test(upperSec)) {
    return upperSec;
  }

  // 3. UCITS / mutual funds with IE/LU ISIN or fund keywords & empty market:
  //    NEVER append `.OL` to the first word (e.g. never `NORDNET.OL`)!
  //    Use ISIN as clean offline fallback until Yahoo ISIN lookup resolves the exact fund ticker.
  const looksLikeFund = isLikelyFundOrEtf(cleanSec, upperIsin, cleanMarket);
  if (looksLikeFund && (!cleanMarket || upperIsin.startsWith('IE') || upperIsin.startsWith('LU'))) {
    if (/^[A-Z]{2}[A-Z0-9]{10}$/.test(upperIsin)) {
      return upperIsin;
    }
  }

  // 4. Extract short ticker token if formatted like "EQUINOR (EQNR)" or clean single token
  const parenTicker = upperSec.match(/\(([A-Z0-9.-]{1,12})\)/);
  const baseToken = (parenTicker ? parenTicker[1] : upperSec.split(/\s+/)[0]).replace(
    /[^A-Z0-9.-]/g,
    ''
  );

  // Check again against compatible companies using extracted token
  const byToken = companies.find(
    (c) =>
      isCompanyCompatibleWithRow(c, upperIsin, currency) &&
      (c.ticker.toUpperCase() === baseToken ||
        c.ticker.toUpperCase().startsWith(`${baseToken}.`) ||
        (c.newsweb_issuer && c.newsweb_issuer.toUpperCase() === baseToken))
  );
  if (byToken) {
    return byToken.ticker.toUpperCase();
  }

  // 5. Infer Yahoo Finance exchange suffix from market, ISIN, or currency (word-boundary safe!)
  if (!baseToken.includes('.')) {
    const isExplicitNonUsMarket =
      OSLO_MARKET_REGEX.test(cleanMarket) ||
      STOCKHOLM_MARKET_REGEX.test(cleanMarket) ||
      COPENHAGEN_MARKET_REGEX.test(cleanMarket) ||
      HELSINKI_MARKET_REGEX.test(cleanMarket) ||
      CANADA_MARKET_REGEX.test(cleanMarket) ||
      GERMANY_MARKET_REGEX.test(cleanMarket) ||
      AMSTERDAM_MARKET_REGEX.test(cleanMarket) ||
      LONDON_MARKET_REGEX.test(cleanMarket);

    // Explicitly recognize US exchanges (e.g. "New York Stock Exchange", "NASDAQ", "NYSE"),
    // while NEVER matching "Nasdaq Stockholm AB" / "Nasdaq Copenhagen A/S" / "Nasdaq Helsinki"!
    if (
      !isExplicitNonUsMarket &&
      (US_MARKET_REGEX.test(cleanMarket) ||
        upperIsin.startsWith('US') ||
        currency === 'USD')
    ) {
      return baseToken || 'UNKNOWN';
    }

    if (
      OSLO_MARKET_REGEX.test(cleanMarket) ||
      upperIsin.startsWith('NO') ||
      (!upperIsin && !cleanMarket && currency === 'NOK' && !looksLikeFund)
    ) {
      return `${baseToken}.OL`;
    }
    if (
      STOCKHOLM_MARKET_REGEX.test(cleanMarket) ||
      upperIsin.startsWith('SE') ||
      (!upperIsin && !cleanMarket && currency === 'SEK')
    ) {
      return `${baseToken}.ST`;
    }
    if (
      COPENHAGEN_MARKET_REGEX.test(cleanMarket) ||
      upperIsin.startsWith('DK') ||
      (!upperIsin && !cleanMarket && currency === 'DKK')
    ) {
      return `${baseToken}.CO`;
    }
    if (HELSINKI_MARKET_REGEX.test(cleanMarket) || upperIsin.startsWith('FI')) {
      return `${baseToken}.HE`;
    }
    if (
      CANADA_MARKET_REGEX.test(cleanMarket) ||
      upperIsin.startsWith('CA') ||
      (!upperIsin && !cleanMarket && currency === 'CAD')
    ) {
      return `${baseToken}.TO`;
    }
    if (GERMANY_MARKET_REGEX.test(cleanMarket) || upperIsin.startsWith('DE')) {
      return `${baseToken}.DE`;
    }
    if (AMSTERDAM_MARKET_REGEX.test(cleanMarket) || upperIsin.startsWith('NL')) {
      return `${baseToken}.AS`;
    }
    if (LONDON_MARKET_REGEX.test(cleanMarket) || upperIsin.startsWith('GB')) {
      return `${baseToken}.L`;
    }
  }

  return baseToken || 'UNKNOWN';
}

function normalizeHeaderCell(raw: string): string {
  return raw
    .replace(/[\u00A0\u202F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function computeOpeningBalanceKey(
  tx: Pick<Transaction, 'account_id' | 'ticker' | 'shares' | 'price'>
): string {
  return [
    'opening',
    tx.account_id.toLowerCase(),
    tx.ticker.toUpperCase(),
    tx.shares.toFixed(4),
    tx.price.toFixed(4),
  ].join('|');
}

function detectHeaderRow(nonEmptyLines: Array<{ lineNum: number; line: string }>): {
  headerIndex: number;
  delimiter: string;
  headers: string[];
  format: 'transactions' | 'holdings' | null;
} {
  const maxScan = Math.min(nonEmptyLines.length, 10);
  const txDateKeys = [
    'handelsdag',
    'bokføringsdag',
    'oppgjørsdag',
    'trade date',
    'accounting date',
    'settlement date',
    'affärsdag',
    'bokföringsdag',
    'dato',
    'date',
  ];
  const txTypeKeys = ['transaksjonstype', 'transaction type', 'transaktionstyp', 'type'];
  const hSharesKeys = ['antall', 'antal', 'shares', 'quantity', 'kvantum'];
  const hGavKeys = ['gav', 'snittkurs', 'average', 'avg price', 'anskaffelseskurs'];
  const hNameKeys = ['handel', 'navn', 'verdipapir', 'namn', 'security', 'name', 'ticker', 'instrument'];

  for (let i = 0; i < maxScan; i += 1) {
    const candidateLine = nonEmptyLines[i].line;
    if (/^sep=./i.test(candidateLine.trim())) continue;

    const delimiter = detectDelimiter(candidateLine);
    const headers = parseCsvLine(candidateLine, delimiter).map(normalizeHeaderCell);

    const hasTxDate = findColumnIndex(headers, txDateKeys) !== -1;
    const hasTxType = findColumnIndex(headers, txTypeKeys) !== -1;
    if (hasTxDate && hasTxType) {
      return { headerIndex: i, delimiter, headers, format: 'transactions' };
    }

    const hasShares = findColumnIndex(headers, hSharesKeys) !== -1;
    const hasGav = findColumnIndex(headers, hGavKeys) !== -1;
    const hasName = findColumnIndex(headers, hNameKeys) !== -1;
    if (hasShares && hasGav && hasName) {
      return { headerIndex: i, delimiter, headers, format: 'holdings' };
    }
  }

  const firstLine = nonEmptyLines[0].line;
  const fallbackDelim = detectDelimiter(firstLine);
  return {
    headerIndex: 0,
    delimiter: fallbackDelim,
    headers: parseCsvLine(firstLine, fallbackDelim).map(normalizeHeaderCell),
    format: null,
  };
}

export function computeOpeningAccountTickerKey(
  tx: Pick<Transaction, 'account_id' | 'ticker'>
): string {
  return `${tx.account_id.trim().toLowerCase()}|${tx.ticker.trim().toUpperCase()}`;
}

export function isOpeningBalanceEquivalent(
  existing: Pick<Transaction, 'shares' | 'price' | 'fx_rate'>,
  incoming: Pick<Transaction, 'shares' | 'price' | 'fx_rate'>
): boolean {
  return (
    Math.abs(existing.shares - incoming.shares) <= 1e-4 &&
    Math.abs(existing.price - incoming.price) <= 0.01 &&
    Math.abs(existing.fx_rate - incoming.fx_rate) <= 0.02
  );
}

function findColumnIndex(
  headers: string[],
  candidates: string[],
  excludeSubstrings: string[] = []
): number {
  const isExcluded = (h: string): boolean =>
    excludeSubstrings.some((ex) => h.includes(ex));

  for (const candidate of candidates) {
    const exact = headers.findIndex((h) => h === candidate && !isExcluded(h));
    if (exact !== -1) return exact;
  }
  for (const candidate of candidates) {
    const partial = headers.findIndex((h) => h.includes(candidate) && !isExcluded(h));
    if (partial !== -1) return partial;
  }
  return -1;
}

/**
 * Parses a Nordnet CSV export (UTF-8 / UTF-16LE / UTF-16BE, semicolon or tab delimited)
 * and checks deterministically for duplicates against existing transactions.
 */
export function parseNordnetCsv(
  input: string | Buffer | Uint8Array,
  options: ParseNordnetOptions
): NordnetImportPreview {
  const { text, encoding } = decodeNordnetCsvInput(input);
  const rawLines = text.split(/\r?\n/);

  const nonEmptyLines: Array<{ lineNum: number; line: string }> = [];
  for (let i = 0; i < rawLines.length; i += 1) {
    const line = rawLines[i];
    if (line.trim().length > 0 && !line.trim().startsWith('#')) {
      nonEmptyLines.push({ lineNum: i + 1, line });
    }
  }

  if (nonEmptyLines.length === 0) {
    return {
      delimiter: ';',
      detectedEncoding: encoding,
      newRows: [],
      duplicates: [],
      skipped: [],
      errors: [{ rowNumber: 1, message: 'CSV-filen er tom.', rawLine: '' }],
      summary: { totalRows: 0, newCount: 0, duplicateCount: 0, skippedCount: 0, errorCount: 1 },
    };
  }

  const { headerIndex, delimiter, headers, format } = detectHeaderRow(nonEmptyLines);

  // Build existing fingerprint multiset & opening_balance index for deterministic idempotent dedup
  const existingFpCounts = new Map<string, number>();
  const existingOpeningKeys = new Set<string>();
  const existingOpeningByAccTicker = new Map<string, Transaction>();
  for (const tx of options.existingTransactions) {
    const fp = computeTransactionFingerprint(tx);
    existingFpCounts.set(fp, (existingFpCounts.get(fp) ?? 0) + 1);
    if (tx.type === 'opening_balance') {
      existingOpeningKeys.add(computeOpeningBalanceKey(tx));
      existingOpeningByAccTicker.set(computeOpeningAccountTickerKey(tx), tx);
    }
  }

  const seenInBatch = new Set<string>();
  const seenOpeningInBatch = new Set<string>();
  const seenAccTickerInBatch = new Set<string>();
  const companies = options.companies ?? [];

  const newRows: ParsedNordnetRow[] = [];
  const duplicates: ParsedNordnetRow[] = [];
  const skipped: SkippedNordnetRow[] = [];
  const errors: NordnetParseError[] = [];

  if (!format) {
    return {
      delimiter,
      detectedEncoding: encoding,
      newRows: [],
      duplicates: [],
      skipped: [],
      errors: [
        {
          rowNumber: nonEmptyLines[0].lineNum,
          message:
            'Gjenkjente ikke Nordnet CSV-kolonner. Forventet enten Transaksjoner (Handelsdag/Bokføringsdag + Transaksjonstype) eller Beholdning (Handel/Navn + Antall + GAV).',
          rawLine: nonEmptyLines[0].line,
        },
      ],
      summary: { totalRows: 0, newCount: 0, duplicateCount: 0, skippedCount: 0, errorCount: 1 },
    };
  }

  if (format === 'holdings') {
    const hIdx = {
      security: findColumnIndex(headers, ['handel', 'navn', 'verdipapir', 'namn', 'security', 'name', 'ticker', 'instrument']),
      account: findColumnIndex(headers, ['portefølje', 'konto', 'kontonummer', 'account', 'account_id']),
      currency: findColumnIndex(headers, ['valuta', 'currency']),
      shares: findColumnIndex(headers, ['antall', 'antal', 'shares', 'quantity', 'kvantum']),
      gav: findColumnIndex(headers, ['gav', 'snittkurs', 'average', 'avg price', 'anskaffelseskurs']),
      lastPrice: findColumnIndex(
        headers,
        ['siste kurs', 'siste', 'last price', 'last', 'kurs', 'price'],
        ['valutakurs', 'vekslingskurs', 'exchange rate', 'snittkurs']
      ),
      valueNok: findColumnIndex(headers, ['verdi nok', 'markedsverdi', 'value nok']),
      gainNok: findColumnIndex(headers, ['avkast. nok', 'avkast nok', 'avkastning nok', 'return nok', 'gain nok']),
      isin: findColumnIndex(headers, ['isin']),
      market: findColumnIndex(headers, ['market', 'marked', 'børs', 'exchange']),
    };

    const openingDate = options.openingBalanceDate ?? new Date().toISOString().slice(0, 10);

    for (let i = headerIndex + 1; i < nonEmptyLines.length; i += 1) {
      const { lineNum, line } = nonEmptyLines[i];
      const fields = parseCsvLine(line, delimiter);
      const getField = (idx: number): string => (idx >= 0 ? (fields[idx] ?? '').trim() : '');

      const rawSecurity = getField(hIdx.security);
      const lowerSec = rawSecurity.toLowerCase();
      if (
        !rawSecurity ||
        lowerSec === 'totalt' ||
        lowerSec === 'total' ||
        lowerSec === 'sum' ||
        lowerSec === 'kontanter' ||
        lowerSec === 'cash'
      ) {
        skipped.push({
          rowNumber: lineNum,
          reason: 'Summerings- eller kontantrad hoppet over',
          rawType: 'Beholdning',
          rawSecurity,
        });
        continue;
      }

      const shares = Math.abs(parseNorwegianNumber(getField(hIdx.shares)));
      if (shares <= 0) {
        skipped.push({
          rowNumber: lineNum,
          reason: 'Ingen beholdning (antall ≤ 0)',
          rawType: 'Beholdning',
          rawSecurity,
        });
        continue;
      }

      const rawAccount = getField(hIdx.account);
      const rawCurrency = (getField(hIdx.currency) || 'NOK').trim();
      let currency = rawCurrency.toUpperCase();
      const isin = getField(hIdx.isin).toUpperCase();
      const market = getField(hIdx.market);
      let gav = Math.abs(parseNorwegianNumber(getField(hIdx.gav)));
      let lastPrice = Math.abs(parseNorwegianNumber(getField(hIdx.lastPrice)));
      const valueNok = Math.abs(parseNorwegianNumber(getField(hIdx.valueNok)));
      const rawGainNok = getField(hIdx.gainNok);
      const hasGainNok =
        hIdx.gainNok >= 0 &&
        rawGainNok.trim().length > 0 &&
        rawGainNok.trim() !== '-' &&
        rawGainNok.trim() !== '–';
      // CRITICAL: NEVER use Math.abs() on Avkast. NOK — negative return must preserve its minus sign!
      const gainNok = hasGainNok ? parseNorwegianNumber(rawGainNok) : null;

      // #18: Automatic GBp/GBX pence -> GBP normalization (100x fix)
      const isRawPence = rawCurrency === 'GBp' || rawCurrency.toUpperCase() === 'GBX';
      const isImplicitPence =
        currency === 'GBP' &&
        valueNok > 0 &&
        lastPrice > 0 &&
        shares > 0 &&
        valueNok / (shares * lastPrice) < 0.5;

      if (isRawPence || isImplicitPence) {
        currency = 'GBP';
        gav = gav > 0 ? Math.round((gav / 100) * 10000) / 10000 : 0;
        lastPrice = lastPrice > 0 ? Math.round((lastPrice / 100) * 10000) / 10000 : 0;
      }

      const price = gav > 0 ? gav : lastPrice;
      if (price <= 0) {
        errors.push({
          rowNumber: lineNum,
          message: `Manglende GAV/kurs for ${rawSecurity}`,
          rawLine: line,
        });
        continue;
      }

      let fxRate = 1;
      let purchaseFxSource: ParsedNordnetRow['purchaseFxSource'] =
        currency === 'NOK' ? 'nok' : 'current_fx';

      if (currency !== 'NOK' && valueNok > 0 && shares > 0 && price > 0) {
        let computedFromGain = false;
        if (gainNok !== null && Number.isFinite(gainNok)) {
          const costBasisNok = valueNok - gainNok;
          if (costBasisNok > 0) {
            const impliedPurchaseFx = costBasisNok / (shares * price);
            if (Number.isFinite(impliedPurchaseFx) && impliedPurchaseFx > 0) {
              fxRate = Math.round(impliedPurchaseFx * 10000) / 10000;
              purchaseFxSource = 'avkast_nok';
              computedFromGain = true;
            }
          }
        }
        if (!computedFromGain && lastPrice > 0) {
          const impliedCurrentFx = valueNok / (shares * lastPrice);
          if (Number.isFinite(impliedCurrentFx) && impliedCurrentFx > 0) {
            fxRate = Math.round(impliedCurrentFx * 10000) / 10000;
            purchaseFxSource = 'current_fx';
          }
        }
      }

      const accountId = resolveAccountId(
        rawAccount,
        options.accounts,
        options.accountMapping,
        options.defaultAccountId
      );
      const ticker = resolveTicker(rawSecurity, isin, currency, 'opening_balance', companies, market);
      const assetType: AssetType = isLikelyFundOrEtf(rawSecurity, isin, market)
        ? 'index_fund'
        : 'equity';

      const tx: Omit<Transaction, 'id'> = {
        date: openingDate,
        account_id: accountId,
        ticker,
        type: 'opening_balance',
        shares,
        price,
        currency,
        fx_rate: fxRate,
        fee: 0,
        note: 'Importert fra Nordnet beholdningsoversikt',
      };

      const fingerprint = computeTransactionFingerprint(tx);
      const openingKey = computeOpeningBalanceKey(tx);
      const accTickerKey = computeOpeningAccountTickerKey(tx);
      const existingOpening = existingOpeningByAccTicker.get(accTickerKey);

      const parsedRow: ParsedNordnetRow = {
        rowNumber: lineNum,
        fingerprint,
        rawAccount,
        rawType: 'Beholdning',
        rawSecurity,
        isin,
        market: market || undefined,
        assetType,
        lastPrice: lastPrice > 0 ? lastPrice : undefined,
        expectedValueNok: valueNok > 0 ? Math.round(valueNok * 100) / 100 : undefined,
        purchaseFxSource,
        transaction: tx,
      };

      const existingCount = existingFpCounts.get(fingerprint) ?? 0;
      const isExactDup =
        existingCount > 0 ||
        seenInBatch.has(fingerprint) ||
        existingOpeningKeys.has(openingKey) ||
        seenOpeningInBatch.has(openingKey) ||
        seenAccTickerInBatch.has(accTickerKey) ||
        (existingOpening !== undefined && isOpeningBalanceEquivalent(existingOpening, tx));

      if (isExactDup) {
        if (existingCount > 0) {
          existingFpCounts.set(fingerprint, existingCount - 1);
        }
        duplicates.push(parsedRow);
      } else {
        if (existingOpening) {
          parsedRow.replacesExistingOpeningBalance = true;
          parsedRow.previousOpeningShares = existingOpening.shares;
          parsedRow.previousOpeningPrice = existingOpening.price;
        }
        seenInBatch.add(fingerprint);
        seenOpeningInBatch.add(openingKey);
        seenAccTickerInBatch.add(accTickerKey);
        newRows.push(parsedRow);
      }
    }

    return {
      delimiter,
      detectedEncoding: encoding,
      detectedFormat: 'holdings',
      newRows,
      duplicates,
      skipped,
      errors,
      summary: {
        totalRows: nonEmptyLines.length - headerIndex - 1,
        newCount: newRows.length,
        duplicateCount: duplicates.length,
        skippedCount: skipped.length,
        errorCount: errors.length,
      },
    };
  }

  const colIdx = {
    date: findColumnIndex(headers, [
      'handelsdag',
      'bokføringsdag',
      'oppgjørsdag',
      'trade date',
      'accounting date',
      'settlement date',
      'affärsdag',
      'bokföringsdag',
      'dato',
      'date',
    ]),
    account: findColumnIndex(headers, ['portefølje', 'konto', 'kontonummer', 'account', 'account_id']),
    type: findColumnIndex(headers, ['transaksjonstype', 'transaction type', 'transaktionstyp', 'type']),
    security: findColumnIndex(headers, ['verdipapir', 'ticker', 'instrument', 'papir', 'security', 'name']),
    isin: findColumnIndex(headers, ['isin']),
    shares: findColumnIndex(headers, ['antall', 'antal', 'shares', 'quantity', 'kvantum']),
    price: findColumnIndex(
      headers,
      ['kurs', 'price'],
      ['valutakurs', 'vekslingskurs', 'exchange rate', 'fx']
    ),
    fee: findColumnIndex(headers, ['avgifter', 'kurtasje', 'gebyr', 'fee', 'commission']),
    amount: findColumnIndex(headers, ['beløp', 'belopp', 'amount']),
    currency: findColumnIndex(headers, ['valuta', 'currency']),
    fxRate: findColumnIndex(headers, ['vekslingskurs', 'valutakurs', 'fx_rate', 'fx', 'exchange rate']),
    note: findColumnIndex(headers, ['transaksjonstekst', 'kommentar', 'notat', 'note', 'description']),
  };

  for (let i = headerIndex + 1; i < nonEmptyLines.length; i += 1) {
    const { lineNum, line } = nonEmptyLines[i];
    const fields = parseCsvLine(line, delimiter);

    const getField = (idx: number): string => (idx >= 0 ? (fields[idx] ?? '').trim() : '');

    const rawDate = getField(colIdx.date);
    const rawAccount = getField(colIdx.account);
    const rawType = getField(colIdx.type);
    const rawSecurity = getField(colIdx.security);
    const isin = getField(colIdx.isin);
    const rawShares = getField(colIdx.shares);
    const rawPrice = getField(colIdx.price);
    const rawFee = getField(colIdx.fee);
    const rawAmount = getField(colIdx.amount);
    const rawCurrency = getField(colIdx.currency);
    const rawFxRate = getField(colIdx.fxRate);
    const rawNote = getField(colIdx.note);

    const normalizedDate = normalizeDate(rawDate);
    if (!normalizedDate) {
      errors.push({
        rowNumber: lineNum,
        message: `Ugyldig dato "${rawDate}"`,
        rawLine: line,
      });
      continue;
    }

    const mappedType = mapTransactionType(rawType);
    if (mappedType === 'skip') {
      skipped.push({
        rowNumber: lineNum,
        reason: `Ikke-handelspost (${rawType}) hoppet over`,
        rawType,
        rawSecurity,
      });
      continue;
    }

    if (!mappedType) {
      errors.push({
        rowNumber: lineNum,
        message: `Ukjent transaksjonstype "${rawType}"`,
        rawLine: line,
      });
      continue;
    }

    const rawCurrencyTrim = (rawCurrency || 'NOK').trim();
    const isRawPenceTx = rawCurrencyTrim === 'GBp' || rawCurrencyTrim.toUpperCase() === 'GBX';
    const currency = isRawPenceTx ? 'GBP' : rawCurrencyTrim.toUpperCase();
    const accountId = resolveAccountId(
      rawAccount,
      options.accounts,
      options.accountMapping,
      options.defaultAccountId
    );
    const ticker = resolveTicker(rawSecurity, isin, currency, mappedType, companies);

    let shares = Math.abs(parseNorwegianNumber(rawShares));
    let price = Math.abs(parseNorwegianNumber(rawPrice));
    const amount = Math.abs(parseNorwegianNumber(rawAmount));
    const fee = Math.abs(parseNorwegianNumber(rawFee));
    let fxRate = parseNorwegianNumber(rawFxRate);

    if (fxRate <= 0) {
      fxRate = 1;
    }

    if (isRawPenceTx) {
      price = Math.round((price / 100) * 10000) / 10000;
      if (fxRate > 0 && fxRate < 0.5) {
        fxRate = Math.round(fxRate * 100 * 10000) / 10000;
      }
    }

    if (mappedType === 'deposit' || mappedType === 'withdrawal') {
      shares = 1;
      price = amount > 0 ? amount : price;
    } else if (mappedType === 'dividend') {
      if (shares === 0 && amount > 0) {
        shares = 1;
        price = amount;
      } else if (price === 0 && shares > 0 && amount > 0) {
        price = Math.round((amount / shares) * 10000) / 10000;
      }
    } else {
      if (price === 0 && shares > 0 && amount > 0) {
        price = Math.round((amount / shares) * 10000) / 10000;
      }
      if (shares <= 0) {
        errors.push({
          rowNumber: lineNum,
          message: `Manglende eller ugyldig antall aksjer for ${ticker}`,
          rawLine: line,
        });
        continue;
      }
    }

    const tx: Omit<Transaction, 'id'> = {
      date: normalizedDate,
      account_id: accountId,
      ticker,
      type: mappedType,
      shares,
      price,
      currency,
      fx_rate: fxRate,
      fee,
      note: rawNote || `Nordnet import (${rawType})`,
    };

    const fingerprint = computeTransactionFingerprint(tx);
    const parsedRow: ParsedNordnetRow = {
      rowNumber: lineNum,
      fingerprint,
      rawAccount,
      rawType,
      rawSecurity,
      isin,
      transaction: tx,
    };

    const existingCount = existingFpCounts.get(fingerprint) ?? 0;
    if (existingCount > 0 || seenInBatch.has(fingerprint)) {
      if (existingCount > 0) {
        existingFpCounts.set(fingerprint, existingCount - 1);
      }
      duplicates.push(parsedRow);
    } else {
      seenInBatch.add(fingerprint);
      newRows.push(parsedRow);
    }
  }

  return {
    delimiter,
    detectedEncoding: encoding,
    detectedFormat: 'transactions',
    newRows,
    duplicates,
    skipped,
    errors,
    summary: {
      totalRows: nonEmptyLines.length - headerIndex - 1,
      newCount: newRows.length,
      duplicateCount: duplicates.length,
      skippedCount: skipped.length,
      errorCount: errors.length,
    },
  };
}
