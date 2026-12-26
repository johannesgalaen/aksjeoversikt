import fs from 'node:fs/promises';
import path from 'node:path';
import YahooFinance from 'yahoo-finance2';
import type {
  CompanyConfig,
  CompanyLookupResult,
  CompanyLookupSuggestion,
  FxRatesResult,
  HistoryRange,
  MarketQuote,
  NewsCategory,
  NewsFeedResult,
  NewsItem,
  PriceHistoryPoint,
  PriceHistoryResult,
  ValuationBaseline,
} from './types';

// ============================================================================
// Constants & TTLs
// ============================================================================

const CACHE_ROOT = path.resolve(process.cwd(), '.cache');
const FETCH_TIMEOUT_MS = 4500;

const QUOTE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const HISTORY_TTL_MS = 60 * 60 * 1000; // 1 hour
const FX_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const NEWS_TTL_MS = 15 * 60 * 1000; // 15 minutes
const LOOKUP_TTL_MS = 30 * 60 * 1000; // 30 minutes

const STATIC_FX_FALLBACK_NOK: Record<string, number> = {
  NOK: 1.0,
  USD: 10.95,
  EUR: 11.75,
  SEK: 1.02,
  DKK: 1.57,
  GBP: 13.85,
  CHF: 12.4,
  CAD: 7.8,
  JPY: 0.072,
};

const NORGES_BANK_CURRENCIES = ['USD', 'EUR', 'SEK', 'DKK', 'GBP', 'CHF', 'CAD'];
const HUNDRED_UNIT_CURRENCIES = new Set(['SEK', 'DKK', 'JPY', 'ISK', 'HUF']);

// Singleton Yahoo Finance v4 client
let yahooClientInstance: InstanceType<typeof YahooFinance> | null = null;

function getYahooClient(): InstanceType<typeof YahooFinance> {
  if (!yahooClientInstance) {
    yahooClientInstance = new YahooFinance({
      suppressNotices: ['yahooSurvey', 'ripHistorical'],
    });
  }
  return yahooClientInstance;
}

// ============================================================================
// Timeout & File Cache Helpers
// ============================================================================

async function withTimeout<T>(promise: Promise<T>, timeoutMs = FETCH_TIMEOUT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`Timeout after ${timeoutMs}ms`));
    }, timeoutMs);
  });
  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

interface CacheEnvelope<T> {
  cachedAt: number;
  data: T;
}

function cachePath(namespace: string, key: string): string {
  const safeKey = key.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 120);
  return path.join(CACHE_ROOT, namespace, `${safeKey}.json`);
}

async function readCache<T>(
  namespace: string,
  key: string,
  ttlMs: number
): Promise<{ fresh: T | null; stale: T | null }> {
  try {
    const raw = await fs.readFile(cachePath(namespace, key), 'utf8');
    const parsed = JSON.parse(raw) as CacheEnvelope<T>;
    if (typeof parsed.cachedAt !== 'number' || parsed.data === undefined) {
      return { fresh: null, stale: null };
    }
    if (Date.now() - parsed.cachedAt <= ttlMs) {
      return { fresh: parsed.data, stale: parsed.data };
    }
    return { fresh: null, stale: parsed.data };
  } catch {
    return { fresh: null, stale: null };
  }
}

async function writeCache<T>(namespace: string, key: string, data: T): Promise<void> {
  try {
    const target = cachePath(namespace, key);
    await fs.mkdir(path.dirname(target), { recursive: true });
    const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
    const envelope: CacheEnvelope<T> = { cachedAt: Date.now(), data };
    await fs.writeFile(tmp, JSON.stringify(envelope), 'utf8');
    await fs.rename(tmp, target);
  } catch {
    // Cache failures are non-fatal
  }
}

function asFiniteNumber(val: unknown): number | null {
  return typeof val === 'number' && Number.isFinite(val) ? val : null;
}

function roundTo(num: number, decimals: number): number {
  const factor = Math.pow(10, decimals);
  return Math.round(num * factor) / factor;
}

// ============================================================================
// Deterministic Seeded Generator (for offline price history fallback)
// ============================================================================

function hashString(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function createPrng(seed: number): () => number {
  let state = seed || 123456789;
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function getRangeStartDate(range: HistoryRange, now = new Date()): Date {
  const start = new Date(now.getTime());
  switch (range) {
    case '1M':
      start.setMonth(start.getMonth() - 1);
      break;
    case '3M':
      start.setMonth(start.getMonth() - 3);
      break;
    case '6M':
      start.setMonth(start.getMonth() - 6);
      break;
    case 'YTD':
      start.setMonth(0, 1);
      break;
    case '1Y':
      start.setFullYear(start.getFullYear() - 1);
      break;
    case '3Y':
      start.setFullYear(start.getFullYear() - 3);
      break;
    case '5Y':
      start.setFullYear(start.getFullYear() - 5);
      break;
    case 'MAX':
      start.setFullYear(start.getFullYear() - 5);
      break;
  }
  return start;
}

function computeHistoryStats(points: PriceHistoryPoint[]): {
  startDate: string | null;
  endDate: string | null;
  totalChangePct: number | null;
  cagrPct: number | null;
} {
  if (points.length < 2) {
    return {
      startDate: points[0]?.date ?? null,
      endDate: points[0]?.date ?? null,
      totalChangePct: null,
      cagrPct: null,
    };
  }
  const first = points[0];
  const last = points[points.length - 1];
  if (first.close <= 0 || last.close <= 0) {
    return {
      startDate: first.date,
      endDate: last.date,
      totalChangePct: null,
      cagrPct: null,
    };
  }

  const totalChangePct = roundTo(((last.close - first.close) / first.close) * 100, 2);
  const msDiff = new Date(last.date).getTime() - new Date(first.date).getTime();
  const years = msDiff / (365.25 * 24 * 60 * 60 * 1000);
  const cagrPct =
    years >= 0.15
      ? roundTo((Math.pow(last.close / first.close, 1 / years) - 1) * 100, 2)
      : totalChangePct;

  return {
    startDate: first.date,
    endDate: last.date,
    totalChangePct,
    cagrPct,
  };
}

export function generateSyntheticHistory(
  ticker: string,
  range: HistoryRange,
  anchorPrice: number,
  currency: string
): PriceHistoryResult {
  const now = new Date();
  const start = getRangeStartDate(range, now);
  const points: PriceHistoryPoint[] = [];
  const prng = createPrng(hashString(`${ticker}:${range}`));

  const tradingDays: string[] = [];
  const cursor = new Date(start.getTime());
  while (cursor <= now) {
    const day = cursor.getUTCDay();
    if (day !== 0 && day !== 6) {
      tradingDays.push(cursor.toISOString().slice(0, 10));
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }

  if (tradingDays.length < 2) {
    tradingDays.push(now.toISOString().slice(0, 10));
  }

  // Walk backwards from anchorPrice so the latest point matches currentPrice exactly
  const dailyDrift = 0.00035;
  const dailyVol = ticker === '^GSPC' || ticker === 'OSEBX.OL' ? 0.0085 : 0.0135;

  const closes = new Array<number>(tradingDays.length);
  closes[tradingDays.length - 1] = anchorPrice;
  for (let i = tradingDays.length - 2; i >= 0; i -= 1) {
    const z = (prng() + prng() + prng() - 1.5) * 1.15;
    const ret = dailyDrift + dailyVol * z;
    closes[i] = Math.max(1, closes[i + 1] / (1 + ret));
  }

  for (let i = 0; i < tradingDays.length; i += 1) {
    const close = roundTo(closes[i], 2);
    const prevClose = i > 0 ? closes[i - 1] : close;
    const open = roundTo(prevClose * (1 + (prng() - 0.5) * 0.004), 2);
    const spread = Math.abs(close - open) + close * (0.004 + prng() * 0.008);
    const high = roundTo(Math.max(open, close) + spread * 0.5, 2);
    const low = roundTo(Math.max(0.5, Math.min(open, close) - spread * 0.5), 2);
    const volume = Math.round(250_000 + prng() * 1_800_000);
    points.push({ date: tradingDays[i], open, high, low, close, volume });
  }

  const stats = computeHistoryStats(points);
  return {
    ticker,
    range,
    currency,
    points,
    ...stats,
    source: 'fallback',
    isStale: true,
  };
}

// ============================================================================
// FX Rates (Norges Bank SDMX-JSON -> Yahoo FX -> Stale Cache -> Static Fallback)
// ============================================================================

interface NorgesBankSdmxResponse {
  data?: {
    dataSets?: Array<{
      series?: Record<
        string,
        {
          attributes?: Array<number | null>;
          observations?: Record<string, Array<string | number | null>>;
        }
      >;
    }>;
    structure?: {
      dimensions?: {
        series?: Array<{
          id?: string;
          values?: Array<{ id?: string }>;
        }>;
      };
      attributes?: {
        series?: Array<{
          id?: string;
          values?: Array<{ id?: string; name?: string }>;
        }>;
      };
    };
  };
}

async function fetchNorgesBankFx(): Promise<Record<string, number>> {
  const joined = NORGES_BANK_CURRENCIES.join('+');
  const url = `https://data.norges-bank.no/api/data/EXR/B.${joined}.NOK.SP?format=sdmx-json&lastNObservations=1&locale=en`;

  const response = await withTimeout(
    fetch(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    })
  );

  if (!response.ok) {
    throw new Error(`Norges Bank HTTP ${response.status}`);
  }

  const json = (await response.json()) as NorgesBankSdmxResponse;
  const seriesMap = json.data?.dataSets?.[0]?.series;
  const dims = json.data?.structure?.dimensions?.series ?? [];
  const attrs = json.data?.structure?.attributes?.series ?? [];

  if (!seriesMap) {
    throw new Error('Empty Norges Bank SDMX series');
  }

  const currencyDimIdx = dims.findIndex((d) => d.id === 'BASE_CUR' || d.id === 'CURRENCY');
  const currencyValues = currencyDimIdx >= 0 ? dims[currencyDimIdx].values ?? [] : [];

  const unitMultAttrIdx = attrs.findIndex((a) => a.id === 'UNIT_MULT');
  const unitMultValues = unitMultAttrIdx >= 0 ? attrs[unitMultAttrIdx].values ?? [] : [];

  const rates: Record<string, number> = { NOK: 1.0 };

  for (const [seriesKey, seriesData] of Object.entries(seriesMap)) {
    const keyParts = seriesKey.split(':');
    const cIdx = Number(keyParts[currencyDimIdx >= 0 ? currencyDimIdx : 1]);
    const currencyCode = currencyValues[cIdx]?.id?.toUpperCase();
    if (!currencyCode) continue;

    const obsEntries = Object.values(seriesData.observations ?? {});
    const latestRaw = obsEntries[obsEntries.length - 1]?.[0];
    const numericVal = typeof latestRaw === 'number' ? latestRaw : Number(latestRaw);
    if (!Number.isFinite(numericVal) || numericVal <= 0) continue;

    let divisor = 1;
    if (unitMultAttrIdx >= 0 && Array.isArray(seriesData.attributes)) {
      const attrValIdx = seriesData.attributes[unitMultAttrIdx];
      if (typeof attrValIdx === 'number') {
        const exp = Number(unitMultValues[attrValIdx]?.id ?? '0');
        if (Number.isFinite(exp) && exp > 0) {
          divisor = Math.pow(10, exp);
        }
      }
    } else if (HUNDRED_UNIT_CURRENCIES.has(currencyCode) && numericVal > 20) {
      divisor = 100;
    }

    rates[currencyCode] = roundTo(numericVal / divisor, 6);
  }

  if (Object.keys(rates).length <= 1) {
    throw new Error('Parsed zero FX rates from Norges Bank');
  }

  return rates;
}

async function fetchYahooFxFallback(currencies: string[]): Promise<Record<string, number>> {
  const client = getYahooClient();
  const rates: Record<string, number> = { NOK: 1.0 };
  const targetCurrencies = currencies.filter((c) => c !== 'NOK');

  await Promise.allSettled(
    targetCurrencies.map(async (cur) => {
      const symbol = `${cur}NOK=X`;
      const quote = await withTimeout(client.quote(symbol));
      const price = asFiniteNumber(quote?.regularMarketPrice);
      if (price !== null && price > 0) {
        rates[cur] = roundTo(price, 6);
      }
    })
  );

  return rates;
}

export async function getFxRatesToNok(extraCurrencies: string[] = []): Promise<FxRatesResult> {
  const cacheKey = 'norges-bank-nok';
  const cached = await readCache<FxRatesResult>('fx', cacheKey, FX_TTL_MS);

  const needed = Array.from(
    new Set([...NORGES_BANK_CURRENCIES, ...extraCurrencies.map((c) => c.toUpperCase())])
  ).filter((c) => c !== 'NOK');

  if (cached.fresh) {
    const missingFromCache = needed.filter((c) => cached.fresh!.rates[c] === undefined);
    if (missingFromCache.length === 0) {
      return {
        ...cached.fresh,
        source: 'cache',
        isStale: false,
      };
    }
  }

  try {
    const liveRates = await fetchNorgesBankFx();
    const mergedRates: Record<string, number> = {
      ...STATIC_FX_FALLBACK_NOK,
      ...liveRates,
      NOK: 1.0,
    };

    const missing = needed.filter((c) => liveRates[c] === undefined);
    if (missing.length > 0) {
      try {
        const yahooExtra = await fetchYahooFxFallback(missing);
        Object.assign(mergedRates, yahooExtra);
      } catch {
        // Keep static fallback for exotic currencies
      }
    }

    const result: FxRatesResult = {
      base: 'NOK',
      rates: mergedRates,
      updatedAt: new Date().toISOString(),
      source: 'live',
      isStale: false,
    };
    await writeCache('fx', cacheKey, result);
    return result;
  } catch {
    // Fallback to Yahoo FX
    try {
      const yahooRates = await fetchYahooFxFallback(needed);
      if (Object.keys(yahooRates).length > 1) {
        const result: FxRatesResult = {
          base: 'NOK',
          rates: { ...STATIC_FX_FALLBACK_NOK, ...yahooRates, NOK: 1.0 },
          updatedAt: new Date().toISOString(),
          source: 'live',
          isStale: false,
        };
        await writeCache('fx', cacheKey, result);
        return result;
      }
    } catch {
      // Proceed to stale cache / static fallback
    }

    if (cached.stale) {
      return {
        ...cached.stale,
        source: 'cache',
        isStale: true,
      };
    }

    return {
      base: 'NOK',
      rates: { ...STATIC_FX_FALLBACK_NOK },
      updatedAt: new Date().toISOString(),
      source: 'fallback',
      isStale: true,
    };
  }
}

// ============================================================================
// Quotes
// ============================================================================

function buildFallbackQuote(
  ticker: string,
  fallbackPrice?: number | null,
  fallbackCurrency = 'NOK'
): MarketQuote {
  const hasOverride = fallbackPrice !== undefined && fallbackPrice !== null && fallbackPrice > 0;
  return {
    ticker,
    price: hasOverride ? fallbackPrice : null,
    previousClose: hasOverride ? fallbackPrice : null,
    dailyChange: hasOverride ? 0 : null,
    dailyChangePct: hasOverride ? 0 : null,
    currency: fallbackCurrency,
    updatedAt: new Date().toISOString(),
    source: hasOverride ? 'override' : 'fallback',
    isStale: true,
  };
}

export async function getQuote(
  ticker: string,
  fallbackPrice?: number | null,
  fallbackCurrency = 'NOK'
): Promise<MarketQuote> {
  const normalized = ticker.trim().toUpperCase();
  const cached = await readCache<MarketQuote>('quotes', normalized, QUOTE_TTL_MS);
  if (cached.fresh) {
    return {
      ...cached.fresh,
      source: 'cache',
      isStale: false,
    };
  }

  try {
    const client = getYahooClient();
    const raw = await withTimeout(client.quote(normalized));
    const price = asFiniteNumber(raw?.regularMarketPrice);
    if (price === null || price <= 0) {
      throw new Error(`No valid price for ${normalized}`);
    }

    const previousClose = asFiniteNumber(raw?.regularMarketPreviousClose);
    const dailyChange =
      asFiniteNumber(raw?.regularMarketChange) ??
      (previousClose !== null ? roundTo(price - previousClose, 4) : null);
    const dailyChangePct =
      asFiniteNumber(raw?.regularMarketChangePercent) ??
      (previousClose && previousClose > 0
        ? roundTo(((price - previousClose) / previousClose) * 100, 2)
        : null);

    const rawDivYield = asFiniteNumber(
      (raw as unknown as { trailingAnnualDividendYield?: number; dividendYield?: number })
        ?.trailingAnnualDividendYield ??
        (raw as unknown as { dividendYield?: number })?.dividendYield
    );
    const dividendYieldPct =
      rawDivYield !== null
        ? roundTo(rawDivYield <= 1 ? rawDivYield * 100 : rawDivYield, 2)
        : null;

    const quote: MarketQuote = {
      ticker: normalized,
      price: roundTo(price, 4),
      previousClose: previousClose !== null ? roundTo(previousClose, 4) : null,
      dailyChange: dailyChange !== null ? roundTo(dailyChange, 4) : null,
      dailyChangePct: dailyChangePct !== null ? roundTo(dailyChangePct, 2) : null,
      currency: (raw?.currency ?? fallbackCurrency).toUpperCase(),
      name: raw?.longName ?? raw?.shortName ?? null,
      exchange: raw?.fullExchangeName ?? raw?.exchange ?? null,
      marketCap: asFiniteNumber(raw?.marketCap),
      peRatio: asFiniteNumber(raw?.trailingPE),
      forwardPe: asFiniteNumber(raw?.forwardPE),
      priceToSales: asFiniteNumber(
        (raw as unknown as { priceToSalesTrailing12Months?: number })?.priceToSalesTrailing12Months
      ),
      dividendYieldPct,
      fiftyTwoWeekHigh: asFiniteNumber(raw?.fiftyTwoWeekHigh),
      fiftyTwoWeekLow: asFiniteNumber(raw?.fiftyTwoWeekLow),
      dayHigh: asFiniteNumber(raw?.regularMarketDayHigh),
      dayLow: asFiniteNumber(raw?.regularMarketDayLow),
      volume: asFiniteNumber(raw?.regularMarketVolume),
      updatedAt: new Date().toISOString(),
      source: 'live',
      isStale: false,
    };

    await writeCache('quotes', normalized, quote);
    return quote;
  } catch {
    if (cached.stale) {
      return {
        ...cached.stale,
        source: 'cache',
        isStale: true,
      };
    }
    return buildFallbackQuote(normalized, fallbackPrice, fallbackCurrency);
  }
}

export async function getQuotes(
  tickers: string[],
  fallbackMap: Record<string, { price: number | null; currency: string }> = {}
): Promise<Record<string, MarketQuote>> {
  const uniqueTickers = Array.from(new Set(tickers.map((t) => t.trim().toUpperCase())));
  const entries = await Promise.all(
    uniqueTickers.map(async (ticker) => {
      const fb = fallbackMap[ticker];
      const quote = await getQuote(ticker, fb?.price ?? null, fb?.currency ?? 'NOK');
      return [ticker, quote] as const;
    })
  );
  return Object.fromEntries(entries);
}

// ============================================================================
// Historical Prices
// ============================================================================

export async function getPriceHistory(
  ticker: string,
  range: HistoryRange = '1Y',
  fallbackPrice?: number | null,
  fallbackCurrency = 'NOK'
): Promise<PriceHistoryResult> {
  const normalized = ticker.trim().toUpperCase();
  const cacheKey = `${normalized}_${range}`;
  const cached = await readCache<PriceHistoryResult>('history', cacheKey, HISTORY_TTL_MS);
  if (cached.fresh && cached.fresh.points.length > 0) {
    return {
      ...cached.fresh,
      source: 'cache',
      isStale: false,
    };
  }

  try {
    const client = getYahooClient();
    const now = new Date();
    const period1 = getRangeStartDate(range, now);
    const interval: '1d' | '1wk' = range === '5Y' || range === 'MAX' ? '1wk' : '1d';

    const chartRes = await withTimeout(
      client.chart(normalized, {
        period1,
        period2: now,
        interval,
      })
    );

    const currency = (chartRes?.meta?.currency ?? fallbackCurrency).toUpperCase();
    const rawQuotes = chartRes?.quotes ?? [];
    const byDate = new Map<string, PriceHistoryPoint>();

    for (const q of rawQuotes) {
      const close = asFiniteNumber(q.close);
      if (close === null || close <= 0 || !q.date) continue;
      const dateStr =
        q.date instanceof Date
          ? q.date.toISOString().slice(0, 10)
          : new Date(q.date).toISOString().slice(0, 10);

      byDate.set(dateStr, {
        date: dateStr,
        open: roundTo(asFiniteNumber(q.open) ?? close, 4),
        high: roundTo(asFiniteNumber(q.high) ?? close, 4),
        low: roundTo(asFiniteNumber(q.low) ?? close, 4),
        close: roundTo(close, 4),
        volume: Math.max(0, Math.round(asFiniteNumber(q.volume) ?? 0)),
      });
    }

    const points = Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
    if (points.length < 2) {
      throw new Error(`Insufficient history points for ${normalized}`);
    }

    const stats = computeHistoryStats(points);
    const result: PriceHistoryResult = {
      ticker: normalized,
      range,
      currency,
      points,
      ...stats,
      source: 'live',
      isStale: false,
    };
    await writeCache('history', cacheKey, result);
    return result;
  } catch {
    if (cached.stale && cached.stale.points.length > 0) {
      return {
        ...cached.stale,
        source: 'cache',
        isStale: true,
      };
    }

    const anchor =
      fallbackPrice !== undefined && fallbackPrice !== null && fallbackPrice > 0
        ? fallbackPrice
        : normalized === 'OSEBX.OL'
          ? 1480
          : normalized === '^GSPC'
            ? 5950
            : 100;

    return generateSyntheticHistory(normalized, range, anchor, fallbackCurrency);
  }
}

// ============================================================================
// Company Lookup (for "+ Legg til selskap")
// ============================================================================

function mapYahooCountryToNorwegian(country: string | undefined): string {
  if (!country) return '';
  const map: Record<string, string> = {
    Norway: 'Norge',
    Sweden: 'Sverige',
    Denmark: 'Danmark',
    Finland: 'Finland',
    'United States': 'USA',
    'United Kingdom': 'Storbritannia',
    Germany: 'Tyskland',
    Switzerland: 'Sveits',
    France: 'Frankrike',
    Netherlands: 'Nederland',
  };
  return map[country] ?? country;
}

function mapYahooSectorToNorwegian(sector: string | undefined): string {
  if (!sector) return 'Annet';
  const map: Record<string, string> = {
    Technology: 'Teknologi',
    Energy: 'Energi',
    Industrials: 'Industri',
    'Financial Services': 'Finans',
    Healthcare: 'Helse',
    'Consumer Cyclical': 'Forbruk',
    'Consumer Defensive': 'Dagligvare',
    'Communication Services': 'Kommunikasjon',
    'Basic Materials': 'Råvarer',
    Utilities: 'Forsyning',
    'Real Estate': 'Eiendom',
  };
  return map[sector] ?? sector;
}

function inferExchangeCode(ticker: string, rawExchange: string | undefined): string {
  if (ticker.endsWith('.OL')) return 'OSE';
  if (ticker.endsWith('.ST')) return 'STO';
  if (ticker.endsWith('.CO')) return 'CPH';
  if (ticker.endsWith('.HE')) return 'HEL';
  if (rawExchange === 'NMS' || rawExchange === 'NGM') return 'NASDAQ';
  if (rawExchange === 'NYQ') return 'NYSE';
  return rawExchange ?? '';
}

export async function lookupCompany(
  query: string,
  existingTickers: string[] = []
): Promise<CompanyLookupResult> {
  const trimmed = query.trim();
  const upperQuery = trimmed.toUpperCase();
  const existingSet = new Set(existingTickers.map((t) => t.toUpperCase()));

  if (!trimmed) {
    return {
      query: '',
      found: false,
      alreadyExists: false,
      company: null,
      quote: null,
      baseline: null,
      suggestions: [],
      source: 'fallback',
      isStale: false,
    };
  }

  const cacheKey = `lookup_${upperQuery}`;
  const cached = await readCache<CompanyLookupResult>('lookup', cacheKey, LOOKUP_TTL_MS);
  if (cached.fresh) {
    return {
      ...cached.fresh,
      alreadyExists: cached.fresh.company
        ? existingSet.has(cached.fresh.company.ticker.toUpperCase())
        : existingSet.has(upperQuery),
      source: 'cache',
      isStale: false,
    };
  }

  try {
    const client = getYahooClient();

    // 1. Search suggestions first
    let suggestions: CompanyLookupSuggestion[] = [];
    try {
      const searchRes = await withTimeout(client.search(trimmed, { quotesCount: 6, newsCount: 0 }));
      suggestions = (searchRes?.quotes ?? [])
        .filter((item): item is typeof item & { symbol: string } => {
          return typeof (item as { symbol?: unknown }).symbol === 'string';
        })
        .map((item) => {
          const rec = item as unknown as {
            symbol: string;
            longname?: string;
            shortname?: string;
            exchDisp?: string;
            exchange?: string;
            quoteType?: string;
          };
          return {
            ticker: rec.symbol.toUpperCase(),
            name: rec.longname ?? rec.shortname ?? rec.symbol,
            exchange: rec.exchDisp ?? rec.exchange ?? '',
            quoteType: rec.quoteType ?? 'EQUITY',
          };
        })
        .slice(0, 6);
    } catch {
      suggestions = [];
    }

    // Determine best candidate ticker
    const candidateTicker =
      suggestions.find((s) => s.ticker === upperQuery)?.ticker ??
      (/^[A-Z0-9.-]{1,16}$/.test(upperQuery) ? upperQuery : suggestions[0]?.ticker ?? upperQuery);

    const [quoteRes, summaryRes] = await Promise.allSettled([
      getQuote(candidateTicker),
      withTimeout(
        client.quoteSummary(candidateTicker, {
          modules: ['assetProfile', 'financialData', 'defaultKeyStatistics', 'calendarEvents', 'price'],
        })
      ),
    ]);

    const quote = quoteRes.status === 'fulfilled' && quoteRes.value.price !== null ? quoteRes.value : null;
    const summary = summaryRes.status === 'fulfilled' ? summaryRes.value : null;

    if (!quote && !summary) {
      return {
        query: trimmed,
        found: false,
        alreadyExists: existingSet.has(candidateTicker),
        company: null,
        quote: null,
        baseline: null,
        suggestions,
        source: 'live',
        isStale: false,
      };
    }

    const profile = summary?.assetProfile;
    const fin = summary?.financialData;
    const stats = summary?.defaultKeyStatistics;
    const priceMod = summary?.price;
    const calendar = summary?.calendarEvents;

    const ticker = (priceMod?.symbol ?? quote?.ticker ?? candidateTicker).toUpperCase();
    const sharesOut = asFiniteNumber(stats?.sharesOutstanding);
    const sharesMillions = sharesOut !== null && sharesOut > 0 ? roundTo(sharesOut / 1_000_000, 2) : null;

    const totalRevenue = asFiniteNumber(fin?.totalRevenue);
    const revenuePerShare =
      asFiniteNumber(fin?.revenuePerShare) ??
      (totalRevenue !== null && sharesOut && sharesOut > 0 ? roundTo(totalRevenue / sharesOut, 2) : null);

    const eps = asFiniteNumber(stats?.trailingEps) ?? asFiniteNumber(stats?.forwardEps);
    const freeCashflow = asFiniteNumber(fin?.freeCashflow);
    const fcfPerShare =
      freeCashflow !== null && sharesOut && sharesOut > 0
        ? roundTo(freeCashflow / sharesOut, 2)
        : null;

    const totalDebt = asFiniteNumber(fin?.totalDebt) ?? 0;
    const totalCash = asFiniteNumber(fin?.totalCash) ?? 0;
    const netDebtPerShare =
      sharesOut && sharesOut > 0 ? roundTo((totalDebt - totalCash) / sharesOut, 2) : 0;

    let nextEarningsDate = '';
    const earningsDates = calendar?.earnings?.earningsDate;
    if (Array.isArray(earningsDates) && earningsDates.length > 0) {
      const firstDate = earningsDates[0];
      if (firstDate instanceof Date) {
        nextEarningsDate = firstDate.toISOString().slice(0, 10);
      } else if (typeof firstDate === 'string' || typeof firstDate === 'number') {
        const parsed = new Date(firstDate);
        if (!Number.isNaN(parsed.getTime())) {
          nextEarningsDate = parsed.toISOString().slice(0, 10);
        }
      }
    }

    const baseline: ValuationBaseline = {
      revenue_per_share: revenuePerShare,
      eps: eps !== null ? roundTo(eps, 2) : null,
      fcf_per_share: fcfPerShare,
      net_debt_per_share: netDebtPerShare,
      shares_millions: sharesMillions,
    };

    const website = profile?.website ?? '';
    const result: CompanyLookupResult = {
      query: trimmed,
      found: true,
      alreadyExists: existingSet.has(ticker),
      company: {
        ticker,
        name: priceMod?.longName ?? priceMod?.shortName ?? quote?.name ?? ticker,
        exchange: inferExchangeCode(ticker, priceMod?.exchange ?? quote?.exchange ?? undefined),
        currency: (priceMod?.currency ?? quote?.currency ?? 'NOK').toUpperCase(),
        sector: mapYahooSectorToNorwegian(profile?.sector),
        country: mapYahooCountryToNorwegian(profile?.country),
        website,
        ir_url: website ? `${website.replace(/\/$/, '')}/investors` : '',
        newsweb_issuer: ticker.endsWith('.OL') ? ticker.replace(/\.OL$/, '') : '',
        next_earnings_date: nextEarningsDate,
      },
      quote,
      baseline,
      suggestions,
      source: 'live',
      isStale: false,
    };

    await writeCache('lookup', cacheKey, result);
    return result;
  } catch {
    if (cached.stale) {
      return {
        ...cached.stale,
        alreadyExists: cached.stale.company
          ? existingSet.has(cached.stale.company.ticker.toUpperCase())
          : existingSet.has(upperQuery),
        source: 'cache',
        isStale: true,
      };
    }

    return {
      query: trimmed,
      found: false,
      alreadyExists: existingSet.has(upperQuery),
      company: null,
      quote: null,
      baseline: null,
      suggestions: [],
      source: 'fallback',
      isStale: true,
    };
  }
}

// ============================================================================
// News & Regulatory Announcements (Oslo Børs NewsWeb + Yahoo RSS)
// ============================================================================

interface NewsWebMessageRaw {
  id?: number | string;
  messageId?: number | string;
  title?: string;
  publishedTime?: string;
  category?: { name?: string; id?: number } | string;
  issuerSign?: string;
  issuerName?: string;
  market?: string;
}

interface NewsWebResponseRaw {
  data?: {
    messages?: NewsWebMessageRaw[];
  };
  messages?: NewsWebMessageRaw[];
}

function classifyNewsCategory(title: string, rawCategory?: string, isNewsWeb = false): NewsCategory {
  const combined = `${title} ${rawCategory ?? ''}`.toLowerCase();
  if (
    combined.includes('meldepliktig') ||
    combined.includes('primærinnsider') ||
    combined.includes('innside') ||
    combined.includes('insider') ||
    combined.includes('mandatory notification') ||
    combined.includes('pdmr') ||
    combined.includes('trade by primary insider')
  ) {
    return 'insider';
  }
  if (
    isNewsWeb ||
    combined.includes('børsmelding') ||
    combined.includes('quarterly') ||
    combined.includes('kvartals') ||
    combined.includes('annual report') ||
    combined.includes('dividend') ||
    combined.includes('utbytte') ||
    combined.includes('share buyback') ||
    combined.includes('tilbakekjøp') ||
    combined.includes('flagging') ||
    combined.includes('generalforsamling')
  ) {
    return 'regulatory';
  }
  return 'news';
}

export function cleanHtmlText(text: string): string {
  const unescaped = text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&mdash;/gi, '—')
    .replace(/&ndash;/gi, '–')
    .replace(/&hellip;/gi, '…')
    .replace(/&#(\d+);/g, (_, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : '';
    })
    .replace(/&amp;/g, '&');

  return unescaped
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(
      /<\/?(?:p|div|br|li|ul|ol|h[1-6]|tr|td|th|blockquote|section|article|header|footer|hr|dt|dd)\b[^>]*\/?>/gi,
      ' '
    )
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function truncateOnWordBoundary(text: string, maxLength = 240): string {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxLength) {
    return normalized;
  }

  const slice = normalized.slice(0, maxLength);
  const lastSpace = slice.lastIndexOf(' ');
  const cut = lastSpace > Math.floor(maxLength * 0.55) ? slice.slice(0, lastSpace) : slice;
  const cleaned = cut.replace(/[\s,;:\-–—(\[{'"/]+$/g, '').trimEnd();

  if (!cleaned) {
    return `${slice.trimEnd()}…`;
  }
  return cleaned.endsWith('…') ? cleaned : `${cleaned}…`;
}

function decodeXmlEntities(text: string): string {
  return cleanHtmlText(text);
}

function parseRssItems(xml: string): Array<{
  title: string;
  link: string;
  description: string;
  pubDate: string;
  guid: string;
}> {
  const items: Array<{
    title: string;
    link: string;
    description: string;
    pubDate: string;
    guid: string;
  }> = [];

  const itemRegex = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let match: RegExpExecArray | null = itemRegex.exec(xml);
  while (match !== null) {
    const block = match[1];
    const extract = (tag: string): string => {
      const m = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'));
      return m ? decodeXmlEntities(m[1]) : '';
    };
    const title = extract('title');
    const link = extract('link');
    const description = extract('description');
    const pubDate = extract('pubDate');
    const guid = extract('guid') || link || title;
    if (title) {
      items.push({ title, link, description, pubDate, guid });
    }
    match = itemRegex.exec(xml);
  }
  return items;
}

async function fetchNewsWebForCompany(company: CompanyConfig): Promise<NewsItem[]> {
  const issuer =
    company.newsweb_issuer?.trim() ||
    (company.ticker.endsWith('.OL') ? company.ticker.replace(/\.OL$/, '') : '');
  if (!issuer) return [];

  const toDate = new Date().toISOString().slice(0, 10);
  const from = new Date();
  from.setDate(from.getDate() - 60);
  const fromDate = from.toISOString().slice(0, 10);

  const url = `https://api3.oslo.oslobors.no/v1/newsreader/list?issuer=${encodeURIComponent(
    issuer
  )}&market=XOSL&fromDate=${fromDate}&toDate=${toDate}`;

  const response = await withTimeout(
    fetch(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    })
  );
  if (!response.ok) {
    throw new Error(`NewsWeb HTTP ${response.status}`);
  }

  const json = (await response.json()) as NewsWebResponseRaw;
  const messages = json.data?.messages ?? json.messages ?? [];

  return messages.slice(0, 8).map((msg, idx) => {
    const msgId = String(msg.id ?? msg.messageId ?? `${issuer}-${idx}`);
    const title = (msg.title ?? 'Børsmelding').trim();
    const catName = typeof msg.category === 'string' ? msg.category : msg.category?.name ?? '';
    const publishedAt = msg.publishedTime
      ? new Date(msg.publishedTime).toISOString()
      : new Date().toISOString();

    return {
      id: `newsweb-${msgId}`,
      ticker: company.ticker,
      companyName: company.name,
      companyStatus: company.status,
      title,
      summary: catName ? `Oslo Børs / NewsWeb · ${catName}` : 'Oslo Børs / NewsWeb børsmelding',
      url: `https://newsweb.oslobors.no/message/${msgId}`,
      source: 'NewsWeb (Oslo Børs)',
      category: classifyNewsCategory(title, catName, true),
      publishedAt,
    };
  });
}

async function fetchYahooRssForCompany(company: CompanyConfig): Promise<NewsItem[]> {
  const url = `https://feeds.finance.yahoo.com/rss/2.0/headline?s=${encodeURIComponent(
    company.ticker
  )}&region=US&lang=en-US`;

  const response = await withTimeout(
    fetch(url, {
      headers: {
        Accept: 'application/rss+xml, application/xml, text/xml',
        'User-Agent': 'Aksjeoversikt/1.0',
      },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    })
  );
  if (!response.ok) {
    throw new Error(`Yahoo RSS HTTP ${response.status}`);
  }

  const xml = await response.text();
  const parsed = parseRssItems(xml);

  return parsed.slice(0, 6).map((item, idx) => {
    const parsedDate = item.pubDate ? new Date(item.pubDate) : new Date();
    const publishedAt = Number.isNaN(parsedDate.getTime())
      ? new Date().toISOString()
      : parsedDate.toISOString();

    return {
      id: `rss-${company.ticker}-${hashString(item.guid || String(idx))}`,
      ticker: company.ticker,
      companyName: company.name,
      companyStatus: company.status,
      title: item.title,
      summary: truncateOnWordBoundary(item.description, 240),
      url: item.link || company.ir_url || company.website || '',
      source: 'Yahoo Finance RSS',
      category: classifyNewsCategory(item.title, item.description, false),
      publishedAt,
    };
  });
}

function buildOfflineNewsFallback(companies: CompanyConfig[]): NewsItem[] {
  const today = new Date().toISOString();
  return companies.map((company) => ({
    id: `offline-ir-${company.ticker}`,
    ticker: company.ticker,
    companyName: company.name,
    companyStatus: company.status,
    title: company.next_earnings_date
      ? `${company.name} – Neste planlagte kvartalsrapport ${company.next_earnings_date}`
      : `${company.name} – Investor Relations & børsmeldinger`,
    summary:
      'Offline-modus eller midlertidig utilgjengelig nyhetskilde. Åpne selskapets IR-side eller prøv oppdatering senere.',
    url: company.ir_url || company.website || '',
    source: 'Lokal oversikt (offline)',
    category: 'regulatory',
    publishedAt: today,
  }));
}

export async function getCompanyNews(
  companies: CompanyConfig[],
  options: { ticker?: string; limit?: number } = {}
): Promise<NewsFeedResult> {
  const targetCompanies = options.ticker
    ? companies.filter((c) => c.ticker.toUpperCase() === options.ticker!.toUpperCase())
    : companies;

  if (targetCompanies.length === 0) {
    return {
      items: [],
      updatedAt: new Date().toISOString(),
      source: 'cache',
      isStale: false,
    };
  }

  const cacheKey = options.ticker
    ? `news_v2_${options.ticker.toUpperCase()}`
    : `news_v2_all_${targetCompanies.map((c) => c.ticker).sort().join('_')}`;

  const cached = await readCache<NewsFeedResult>('news', cacheKey, NEWS_TTL_MS);
  if (cached.fresh) {
    return {
      ...cached.fresh,
      items: options.limit ? cached.fresh.items.slice(0, options.limit) : cached.fresh.items,
      source: 'cache',
      isStale: false,
    };
  }

  const fetchedItems: NewsItem[] = [];
  let anyLiveSucceeded = false;

  await Promise.allSettled(
    targetCompanies.map(async (company) => {
      const tasks: Array<Promise<NewsItem[]>> = [];
      if (company.newsweb_issuer || company.ticker.endsWith('.OL')) {
        tasks.push(fetchNewsWebForCompany(company));
      }
      tasks.push(fetchYahooRssForCompany(company));

      const results = await Promise.allSettled(tasks);
      for (const res of results) {
        if (res.status === 'fulfilled' && res.value.length > 0) {
          anyLiveSucceeded = true;
          fetchedItems.push(...res.value);
        }
      }
    })
  );

  if (anyLiveSucceeded && fetchedItems.length > 0) {
    // Deduplicate by normalized title + ticker
    const seen = new Set<string>();
    const deduped = fetchedItems
      .filter((item) => {
        const key = `${item.ticker}:${item.title.toLowerCase()}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));

    const result: NewsFeedResult = {
      items: deduped,
      updatedAt: new Date().toISOString(),
      source: 'live',
      isStale: false,
    };
    await writeCache('news', cacheKey, result);
    return {
      ...result,
      items: options.limit ? result.items.slice(0, options.limit) : result.items,
    };
  }

  if (cached.stale) {
    return {
      ...cached.stale,
      items: options.limit ? cached.stale.items.slice(0, options.limit) : cached.stale.items,
      source: 'cache',
      isStale: true,
    };
  }

  const fallbackItems = buildOfflineNewsFallback(targetCompanies);
  return {
    items: options.limit ? fallbackItems.slice(0, options.limit) : fallbackItems,
    updatedAt: new Date().toISOString(),
    source: 'fallback',
    isStale: true,
  };
}
