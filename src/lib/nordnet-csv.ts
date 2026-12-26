import { computeTransactionFingerprint, parseCsvLine } from './storage';
import type {
  Account,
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
  accountMapping?: Record<string, string>;
}

/**
 * Decodes raw CSV bytes or text with automatic UTF-16LE / UTF-16BE / UTF-8 BOM handling.
 */
export function decodeNordnetCsvInput(input: string | Buffer | Uint8Array): {
  text: string;
  encoding: 'utf-8' | 'utf-16le' | 'utf-16be';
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

  // UTF-8 BOM: EF BB BF
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return {
      text: buf.subarray(3).toString('utf8'),
      encoding: 'utf-8',
    };
  }

  return {
    text: buf.toString('utf8').replace(/^\uFEFF/, ''),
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
      // European format: 1.234,56
      cleaned = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      // US format: 1,234.56
      cleaned = cleaned.replace(/,/g, '');
    }
  } else if (hasComma) {
    cleaned = cleaned.replace(',', '.');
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

function resolveTicker(
  rawSecurity: string,
  isin: string,
  currency: string,
  txType: TransactionType,
  companies: CompanyConfig[]
): string {
  if (txType === 'deposit' || txType === 'withdrawal') {
    return 'CASH';
  }

  const cleanSec = rawSecurity.trim();
  const upperSec = cleanSec.toUpperCase();

  if (!cleanSec) {
    return 'UNKNOWN';
  }

  // 1. Direct match against existing companies by ticker, newsweb_issuer, or name
  const direct = companies.find(
    (c) =>
      c.ticker.toUpperCase() === upperSec ||
      (c.newsweb_issuer && c.newsweb_issuer.toUpperCase() === upperSec) ||
      c.name.toUpperCase() === upperSec ||
      c.name.toUpperCase().startsWith(`${upperSec} `)
  );
  if (direct) {
    return direct.ticker.toUpperCase();
  }

  // 2. If it already has an exchange suffix (e.g. EQNR.OL, EVO.ST)
  if (/^[A-Z0-9-]+\.[A-Z]{1,4}$/.test(upperSec)) {
    return upperSec;
  }

  // 3. Extract short ticker token if formatted like "EQUINOR (EQNR)" or clean single token
  const parenTicker = upperSec.match(/\(([A-Z0-9.-]{1,12})\)/);
  const baseToken = (parenTicker ? parenTicker[1] : upperSec.split(/\s+/)[0]).replace(
    /[^A-Z0-9.-]/g,
    ''
  );

  // Check again against companies using extracted token
  const byToken = companies.find(
    (c) =>
      c.ticker.toUpperCase() === baseToken ||
      c.ticker.toUpperCase().startsWith(`${baseToken}.`) ||
      (c.newsweb_issuer && c.newsweb_issuer.toUpperCase() === baseToken)
  );
  if (byToken) {
    return byToken.ticker.toUpperCase();
  }

  // 4. Infer Nordic Yahoo Finance exchange suffix from ISIN or currency
  const upperIsin = isin.trim().toUpperCase();
  if (!baseToken.includes('.')) {
    if (upperIsin.startsWith('NO') || (!upperIsin && currency === 'NOK')) {
      return `${baseToken}.OL`;
    }
    if (upperIsin.startsWith('SE') || (!upperIsin && currency === 'SEK')) {
      return `${baseToken}.ST`;
    }
    if (upperIsin.startsWith('DK') || (!upperIsin && currency === 'DKK')) {
      return `${baseToken}.CO`;
    }
    if (upperIsin.startsWith('FI')) {
      return `${baseToken}.HE`;
    }
  }

  return baseToken || 'UNKNOWN';
}

function findColumnIndex(headers: string[], candidates: string[]): number {
  for (const candidate of candidates) {
    const exact = headers.findIndex((h) => h === candidate);
    if (exact !== -1) return exact;
  }
  for (const candidate of candidates) {
    const partial = headers.findIndex((h) => h.includes(candidate));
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

  const headerLine = nonEmptyLines[0].line;
  const delimiter = detectDelimiter(headerLine);
  const headers = parseCsvLine(headerLine, delimiter).map((h) => h.trim().toLowerCase());

  const colIdx = {
    date: findColumnIndex(headers, ['handelsdag', 'bokføringsdag', 'oppgjørsdag', 'dato', 'date']),
    account: findColumnIndex(headers, ['portefølje', 'konto', 'kontonummer', 'account', 'account_id']),
    type: findColumnIndex(headers, ['transaksjonstype', 'type']),
    security: findColumnIndex(headers, ['verdipapir', 'ticker', 'instrument', 'papir']),
    isin: findColumnIndex(headers, ['isin']),
    shares: findColumnIndex(headers, ['antall', 'shares', 'quantity', 'kvantum']),
    price: findColumnIndex(headers, ['kurs', 'price']),
    fee: findColumnIndex(headers, ['avgifter', 'kurtasje', 'gebyr', 'fee', 'commission']),
    amount: findColumnIndex(headers, ['beløp', 'amount']),
    currency: findColumnIndex(headers, ['valuta', 'currency']),
    fxRate: findColumnIndex(headers, ['vekslingskurs', 'valutakurs', 'fx_rate', 'fx']),
    note: findColumnIndex(headers, ['transaksjonstekst', 'kommentar', 'notat', 'note']),
  };

  if (colIdx.date === -1 || colIdx.type === -1) {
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
            'Gjenkjente ikke Nordnet CSV-kolonner. Forventet minst kolonner for dato (Handelsdag/Bokføringsdag) og Transaksjonstype.',
          rawLine: headerLine,
        },
      ],
      summary: { totalRows: 0, newCount: 0, duplicateCount: 0, skippedCount: 0, errorCount: 1 },
    };
  }

  // Build existing fingerprint multiset for deterministic deduplication
  const existingFpCounts = new Map<string, number>();
  for (const tx of options.existingTransactions) {
    const fp = computeTransactionFingerprint(tx);
    existingFpCounts.set(fp, (existingFpCounts.get(fp) ?? 0) + 1);
  }

  const seenInBatch = new Set<string>();
  const companies = options.companies ?? [];

  const newRows: ParsedNordnetRow[] = [];
  const duplicates: ParsedNordnetRow[] = [];
  const skipped: SkippedNordnetRow[] = [];
  const errors: NordnetParseError[] = [];

  for (let i = 1; i < nonEmptyLines.length; i += 1) {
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

    const currency = (rawCurrency || 'NOK').toUpperCase();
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
    newRows,
    duplicates,
    skipped,
    errors,
    summary: {
      totalRows: nonEmptyLines.length - 1,
      newCount: newRows.length,
      duplicateCount: duplicates.length,
      skippedCount: skipped.length,
      errorCount: errors.length,
    },
  };
}
