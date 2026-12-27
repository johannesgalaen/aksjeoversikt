import fs from 'node:fs/promises';
import path from 'node:path';
import YahooFinance from 'yahoo-finance2';
import type {
  AssetType,
  CompanyConfig,
  CompanyLookupResult,
  CompanyLookupSuggestion,
  CompanySearchResponse,
  CompanySearchResult,
  DividendMarketHistory,
  FxHistoryPoint,
  FxHistoryResult,
  FxRatesResult,
  HistoryRange,
  MarketDividendEvent,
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
const SEARCH_TTL_MS = 15 * 60 * 1000; // 15 minutes
const DIVIDEND_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

const STATIC_FX_FALLBACK_NOK: Record<string, number> = {
  NOK: 1.0,
  USD: 10.95,
  EUR: 11.75,
  SEK: 1.02,
  DKK: 1.57,
  GBP: 13.85,
  CHF: 12.4,
  CAD: 7.8,
  AUD: 7.05,
  JPY: 0.072,
};

const NORGES_BANK_CURRENCIES = ['USD', 'EUR', 'SEK', 'DKK', 'GBP', 'CHF', 'CAD', 'AUD', 'JPY'];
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

/**
 * Case-sensitive normalization of Yahoo Finance minor-unit currencies (#18):
 * - `GBp` / `GBX` (London pence) -> `{ currency: 'GBP', scale: 0.01 }`
 * - `ILA` (Tel Aviv agorot)      -> `{ currency: 'ILS', scale: 0.01 }`
 * - `ZAc` (Johannesburg cents)   -> `{ currency: 'ZAR', scale: 0.01 }`
 */
export function normalizeYahooCurrencyAndScale(
  rawCurrency?: string | null,
  fallbackCurrency = 'NOK'
): { currency: string; scale: number } {
  const trimmed = (rawCurrency ?? '').trim();
  if (!trimmed) {
    return { currency: fallbackCurrency.trim().toUpperCase() || 'NOK', scale: 1 };
  }
  if (trimmed === 'GBp' || trimmed === 'GBX') {
    return { currency: 'GBP', scale: 0.01 };
  }
  if (trimmed === 'ILA') {
    return { currency: 'ILS', scale: 0.01 };
  }
  if (trimmed === 'ZAc') {
    return { currency: 'ZAR', scale: 0.01 };
  }
  return { currency: trimmed.toUpperCase(), scale: 1 };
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
      return new Date('1990-01-01T00:00:00Z');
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

interface FetchedFxBundle {
  rates: Record<string, number>;
  previousRates: Record<string, number>;
  dailyChangePct: Record<string, number>;
}

async function fetchNorgesBankFx(): Promise<FetchedFxBundle> {
  const joined = NORGES_BANK_CURRENCIES.join('+');
  const url = `https://data.norges-bank.no/api/data/EXR/B.${joined}.NOK.SP?format=sdmx-json&lastNObservations=2&locale=en`;

  const response = await withTimeout(
    fetch(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(3500),
    }),
    3500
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
  const previousRates: Record<string, number> = { NOK: 1.0 };
  const dailyChangePct: Record<string, number> = { NOK: 0 };

  for (const [seriesKey, seriesData] of Object.entries(seriesMap)) {
    const keyParts = seriesKey.split(':');
    const cIdx = Number(keyParts[currencyDimIdx >= 0 ? currencyDimIdx : 1]);
    const currencyCode = currencyValues[cIdx]?.id?.toUpperCase();
    if (!currencyCode) continue;

    const obsMap = seriesData.observations ?? {};
    const sortedKeys = Object.keys(obsMap).sort((a, b) => Number(a) - Number(b));
    if (sortedKeys.length === 0) continue;

    const latestRaw = obsMap[sortedKeys[sortedKeys.length - 1]]?.[0];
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

    const latestRate = roundTo(numericVal / divisor, 6);
    rates[currencyCode] = latestRate;

    if (sortedKeys.length >= 2) {
      const prevRaw = obsMap[sortedKeys[sortedKeys.length - 2]]?.[0];
      const prevNum = typeof prevRaw === 'number' ? prevRaw : Number(prevRaw);
      if (Number.isFinite(prevNum) && prevNum > 0) {
        const prevRate = roundTo(prevNum / divisor, 6);
        previousRates[currencyCode] = prevRate;
        dailyChangePct[currencyCode] = roundTo(((latestRate - prevRate) / prevRate) * 100, 3);
      } else {
        previousRates[currencyCode] = latestRate;
        dailyChangePct[currencyCode] = 0;
      }
    } else {
      previousRates[currencyCode] = latestRate;
      dailyChangePct[currencyCode] = 0;
    }
  }

  if (Object.keys(rates).length <= 1) {
    throw new Error('Parsed zero FX rates from Norges Bank');
  }

  return { rates, previousRates, dailyChangePct };
}

async function fetchYahooFxFallback(currencies: string[]): Promise<FetchedFxBundle> {
  const client = getYahooClient();
  const rates: Record<string, number> = { NOK: 1.0 };
  const previousRates: Record<string, number> = { NOK: 1.0 };
  const dailyChangePct: Record<string, number> = { NOK: 0 };
  const targetCurrencies = currencies.filter((c) => c !== 'NOK');

  await Promise.allSettled(
    targetCurrencies.map(async (cur) => {
      const symbol = `${cur}NOK=X`;
      const quote = await withTimeout(client.quote(symbol));
      const price = asFiniteNumber(quote?.regularMarketPrice);
      if (price !== null && price > 0) {
        const rate = roundTo(price, 6);
        rates[cur] = rate;
        const prevClose = asFiniteNumber(quote?.regularMarketPreviousClose);
        if (prevClose !== null && prevClose > 0) {
          const prevRate = roundTo(prevClose, 6);
          previousRates[cur] = prevRate;
          dailyChangePct[cur] = roundTo(((rate - prevRate) / prevRate) * 100, 3);
        } else {
          previousRates[cur] = rate;
          dailyChangePct[cur] = 0;
        }
      }
    })
  );

  return { rates, previousRates, dailyChangePct };
}

export async function getFxRatesToNok(extraCurrencies: string[] = []): Promise<FxRatesResult> {
  const cacheKey = 'norges-bank-nok-v2';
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
    const liveBundle = await fetchNorgesBankFx();
    const mergedRates: Record<string, number> = {
      ...STATIC_FX_FALLBACK_NOK,
      ...liveBundle.rates,
      NOK: 1.0,
    };
    const mergedPrevious: Record<string, number> = {
      ...STATIC_FX_FALLBACK_NOK,
      ...liveBundle.previousRates,
      NOK: 1.0,
    };
    const mergedDailyChange: Record<string, number> = {
      NOK: 0,
      ...liveBundle.dailyChangePct,
    };

    const missing = needed.filter((c) => liveBundle.rates[c] === undefined);
    if (missing.length > 0) {
      try {
        const yahooExtra = await fetchYahooFxFallback(missing);
        Object.assign(mergedRates, yahooExtra.rates);
        Object.assign(mergedPrevious, yahooExtra.previousRates);
        Object.assign(mergedDailyChange, yahooExtra.dailyChangePct);
      } catch {
        // Keep static fallback for exotic currencies
      }
    }

    // Ensure every currency has a matching previousRates & dailyChangePct entry
    for (const code of Object.keys(mergedRates)) {
      if (mergedPrevious[code] === undefined) {
        mergedPrevious[code] = mergedRates[code];
      }
      if (mergedDailyChange[code] === undefined) {
        const prev = mergedPrevious[code];
        mergedDailyChange[code] =
          prev > 0 ? roundTo(((mergedRates[code] - prev) / prev) * 100, 3) : 0;
      }
    }

    const result: FxRatesResult = {
      base: 'NOK',
      rates: mergedRates,
      previousRates: mergedPrevious,
      dailyChangePct: mergedDailyChange,
      updatedAt: new Date().toISOString(),
      source: 'live',
      isStale: false,
    };
    await writeCache('fx', cacheKey, result);
    return result;
  } catch {
    // Fallback to Yahoo FX
    try {
      const yahooBundle = await fetchYahooFxFallback(needed);
      if (Object.keys(yahooBundle.rates).length > 1) {
        const mergedRates = { ...STATIC_FX_FALLBACK_NOK, ...yahooBundle.rates, NOK: 1.0 };
        const mergedPrevious = {
          ...STATIC_FX_FALLBACK_NOK,
          ...yahooBundle.previousRates,
          NOK: 1.0,
        };
        const result: FxRatesResult = {
          base: 'NOK',
          rates: mergedRates,
          previousRates: mergedPrevious,
          dailyChangePct: { NOK: 0, ...yahooBundle.dailyChangePct },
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

    const staticChange: Record<string, number> = {};
    for (const k of Object.keys(STATIC_FX_FALLBACK_NOK)) {
      staticChange[k] = 0;
    }

    return {
      base: 'NOK',
      rates: { ...STATIC_FX_FALLBACK_NOK },
      previousRates: { ...STATIC_FX_FALLBACK_NOK },
      dailyChangePct: staticChange,
      updatedAt: new Date().toISOString(),
      source: 'fallback',
      isStale: true,
    };
  }
}

/**
 * Fetches daily historical FX rates (`${currency}NOK=X`) using a shared 5Y daily cache
 * (`${cur}NOK=X_5Y_1d_v2`), slicing cleanly to the requested range.
 * Falls back to a flat latest FX rate if offline.
 */
export async function getFxHistory(
  currency: string,
  range: HistoryRange = '1Y'
): Promise<FxHistoryResult> {
  const code = currency.trim().toUpperCase();
  const now = new Date();
  const startIso = getRangeStartDate(range, now).toISOString().slice(0, 10);
  const todayIso = now.toISOString().slice(0, 10);

  if (!code || code === 'NOK') {
    return {
      currency: 'NOK',
      range,
      points: [
        { date: startIso, rate: 1 },
        { date: todayIso, rate: 1 },
      ],
      source: 'live',
      isStale: false,
    };
  }

  const symbol = `${code}NOK=X`;
  const isMax = range === 'MAX';
  const cacheKey = isMax ? `${symbol}_MAX_v2` : `${symbol}_5Y_1d_v2`;
  const cached = await readCache<FxHistoryPoint[]>('fx', cacheKey, HISTORY_TTL_MS);

  const slicePoints = (allPts: FxHistoryPoint[]): FxHistoryPoint[] => {
    if (isMax) return allPts;
    const filtered = allPts.filter((p) => p.date >= startIso);
    return filtered.length > 0 ? filtered : allPts.slice(-2);
  };

  if (cached.fresh && cached.fresh.length > 0) {
    return {
      currency: code,
      range,
      points: slicePoints(cached.fresh),
      source: 'cache',
      isStale: false,
    };
  }

  try {
    const client = getYahooClient();
    const period1 = isMax
      ? new Date('1990-01-01T00:00:00Z')
      : getRangeStartDate('5Y', now);
    const interval: '1d' | '1wk' = isMax ? '1wk' : '1d';

    const chartRes = await withTimeout(
      client.chart(symbol, {
        period1,
        period2: now,
        interval,
      })
    );

    const byDate = new Map<string, FxHistoryPoint>();
    for (const q of chartRes?.quotes ?? []) {
      const close = asFiniteNumber(q.close);
      if (close === null || close <= 0 || !q.date) continue;
      const dateStr =
        q.date instanceof Date
          ? q.date.toISOString().slice(0, 10)
          : new Date(q.date).toISOString().slice(0, 10);
      byDate.set(dateStr, { date: dateStr, rate: roundTo(close, 6) });
    }

    const allPoints = Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
    if (allPoints.length < 2) {
      throw new Error(`Insufficient FX history for ${symbol}`);
    }

    await writeCache('fx', cacheKey, allPoints);
    return {
      currency: code,
      range,
      points: slicePoints(allPoints),
      source: 'live',
      isStale: false,
    };
  } catch {
    if (cached.stale && cached.stale.length > 0) {
      return {
        currency: code,
        range,
        points: slicePoints(cached.stale),
        source: 'cache',
        isStale: true,
      };
    }

    // Offline fallback: flat latest FX rate
    const latestFx = await getFxRatesToNok([code]);
    const rate = latestFx.rates[code] ?? STATIC_FX_FALLBACK_NOK[code] ?? 1;
    return {
      currency: code,
      range,
      points: [
        { date: startIso, rate },
        { date: todayIso, rate },
      ],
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
  const cacheKey = `q_v5_${normalized}`;
  const cached = await readCache<MarketQuote>('quotes', cacheKey, QUOTE_TTL_MS);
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
    const rawPrice = asFiniteNumber(raw?.regularMarketPrice);
    if (rawPrice === null || rawPrice <= 0) {
      throw new Error(`No valid price for ${normalized}`);
    }

    const { currency, scale } = normalizeYahooCurrencyAndScale(raw?.currency, fallbackCurrency);
    const price = rawPrice * scale;
    const rawPreviousClose = asFiniteNumber(raw?.regularMarketPreviousClose);
    const previousClose = rawPreviousClose !== null ? rawPreviousClose * scale : null;
    const rawDailyChange = asFiniteNumber(raw?.regularMarketChange);
    const dailyChange =
      rawDailyChange !== null
        ? rawDailyChange * scale
        : previousClose !== null
          ? roundTo(price - previousClose, 4)
          : null;
    const dailyChangePct =
      asFiniteNumber(raw?.regularMarketChangePercent) ??
      (previousClose && previousClose > 0
        ? roundTo(((price - previousClose) / previousClose) * 100, 2)
        : null);

    const rawRec = raw as unknown as {
      trailingAnnualDividendYield?: number;
      trailingAnnualDividendRate?: number;
      dividendYield?: number;
    };
    const rawTrailingRate = asFiniteNumber(rawRec?.trailingAnnualDividendRate);
    const rawDirectYield = asFiniteNumber(rawRec?.dividendYield);
    const rawTrailingYield = asFiniteNumber(rawRec?.trailingAnnualDividendYield);
    // Yahoo Finance v4 unit conventions:
    // - `trailingAnnualDividendYield` is ALWAYS a decimal ratio (e.g. 0.0014 = 0.14%, 0.0541 = 5.41%) -> ×100
    // - `dividendYield` is ALREADY in percent (e.g. 0.20 = 0.20% for CSU.TO, 5.42 = 5.42% for BATS.L) -> keep as-is!
    const dividendYieldPct = (() => {
      const normalizedDirect =
        rawDirectYield !== null && rawDirectYield > 0 ? roundTo(rawDirectYield, 2) : null;
      const normalizedTrailing =
        rawTrailingYield !== null && rawTrailingYield > 0
          ? roundTo(rawTrailingYield * 100, 2)
          : null;

      if (scale !== 1) {
        if (normalizedDirect !== null) return normalizedDirect;
        if (rawTrailingRate !== null && rawTrailingRate > 0 && price > 0) {
          return roundTo((rawTrailingRate / price) * 100, 2);
        }
      }
      // Guard against USD/NOK mismatch on cross-listed Nordic stocks (e.g. EQNR.OL trailing 0.40% vs direct 4.03%)
      if (
        normalizedTrailing !== null &&
        normalizedDirect !== null &&
        normalizedDirect > normalizedTrailing * 4 &&
        normalizedDirect <= 25
      ) {
        return normalizedDirect;
      }
      if (normalizedTrailing !== null) return normalizedTrailing;
      if (normalizedDirect !== null) return normalizedDirect;
      return null;
    })();

    const scaleOptional = (val: number | null): number | null =>
      val !== null ? roundTo(val * scale, 4) : null;

    const quote: MarketQuote = {
      ticker: normalized,
      price: roundTo(price, 4),
      previousClose: previousClose !== null ? roundTo(previousClose, 4) : null,
      dailyChange: dailyChange !== null ? roundTo(dailyChange, 4) : null,
      dailyChangePct: dailyChangePct !== null ? roundTo(dailyChangePct, 2) : null,
      currency,
      name: raw?.longName ?? raw?.shortName ?? null,
      exchange: raw?.fullExchangeName ?? raw?.exchange ?? null,
      quoteType:
        typeof (raw as unknown as { quoteType?: unknown })?.quoteType === 'string'
          ? ((raw as unknown as { quoteType: string }).quoteType).toUpperCase()
          : null,
      marketCap: asFiniteNumber(raw?.marketCap),
      peRatio: asFiniteNumber(raw?.trailingPE),
      forwardPe: asFiniteNumber(raw?.forwardPE),
      priceToSales: asFiniteNumber(
        (raw as unknown as { priceToSalesTrailing12Months?: number })?.priceToSalesTrailing12Months
      ),
      dividendYieldPct,
      fiftyTwoWeekHigh: scaleOptional(asFiniteNumber(raw?.fiftyTwoWeekHigh)),
      fiftyTwoWeekLow: scaleOptional(asFiniteNumber(raw?.fiftyTwoWeekLow)),
      dayHigh: scaleOptional(asFiniteNumber(raw?.regularMarketDayHigh)),
      dayLow: scaleOptional(asFiniteNumber(raw?.regularMarketDayLow)),
      volume: asFiniteNumber(raw?.regularMarketVolume),
      updatedAt: new Date().toISOString(),
      source: 'live',
      isStale: false,
    };

    await writeCache('quotes', cacheKey, quote);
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

interface CachedSeriesPayload {
  currency: string;
  points: PriceHistoryPoint[];
}

function buildSlicedHistoryResponse(
  ticker: string,
  range: HistoryRange,
  payload: CachedSeriesPayload,
  source: PriceHistoryResult['source'],
  isStale: boolean
): PriceHistoryResult {
  const now = new Date();
  const startIso = getRangeStartDate(range, now).toISOString().slice(0, 10);
  const sliced =
    range === 'MAX'
      ? payload.points
      : payload.points.filter((pt) => pt.date >= startIso);

  const effectivePoints = sliced.length >= 2 ? sliced : payload.points.slice(-Math.min(2, payload.points.length));
  const stats = computeHistoryStats(effectivePoints);

  return {
    ticker,
    range,
    currency: payload.currency,
    points: effectivePoints,
    ...stats,
    source,
    isStale,
  };
}

/**
 * Fetches historical prices with strict consistency across ranges:
 * - `1M`, `3M`, `6M`, `YTD`, `1Y`, `3Y`, `5Y` all slice from ONE shared daily 5-year cache (`${ticker}_5Y_1d_v2`)
 *   so overlapping dates ALWAYS have 100% identical close prices.
 * - `MAX` fetches true full history from 1990-01-01 (`${ticker}_MAX_v2`).
 * - NEVER returns fake synthetic curves when Yahoo fails and no stale cache exists; returns `source: 'unavailable'` with `points: []`.
 */
export async function getPriceHistory(
  ticker: string,
  range: HistoryRange = '1Y',
  _fallbackPrice?: number | null,
  fallbackCurrency = 'NOK'
): Promise<PriceHistoryResult> {
  const normalized = ticker.trim().toUpperCase();
  const isMax = range === 'MAX';
  const cacheKey = isMax ? `${normalized}_MAX_v3` : `${normalized}_5Y_1d_v3`;
  const cached = await readCache<CachedSeriesPayload>('history', cacheKey, HISTORY_TTL_MS);

  if (cached.fresh && cached.fresh.points.length >= 2) {
    return buildSlicedHistoryResponse(normalized, range, cached.fresh, 'cache', false);
  }

  try {
    const client = getYahooClient();
    const now = new Date();
    const period1 = isMax
      ? new Date('1990-01-01T00:00:00Z')
      : getRangeStartDate('5Y', now);
    const interval: '1d' | '1wk' = isMax ? '1wk' : '1d';

    const chartRes = await withTimeout(
      client.chart(normalized, {
        period1,
        period2: now,
        interval,
      })
    );

    const { currency, scale } = normalizeYahooCurrencyAndScale(
      chartRes?.meta?.currency,
      fallbackCurrency
    );
    const rawQuotes = chartRes?.quotes ?? [];
    const byDate = new Map<string, PriceHistoryPoint>();

    for (const q of rawQuotes) {
      const rawClose = asFiniteNumber(q.close);
      if (rawClose === null || rawClose <= 0 || !q.date) continue;
      const close = rawClose * scale;
      const dateStr =
        q.date instanceof Date
          ? q.date.toISOString().slice(0, 10)
          : new Date(q.date).toISOString().slice(0, 10);

      byDate.set(dateStr, {
        date: dateStr,
        open: roundTo((asFiniteNumber(q.open) ?? rawClose) * scale, 4),
        high: roundTo((asFiniteNumber(q.high) ?? rawClose) * scale, 4),
        low: roundTo((asFiniteNumber(q.low) ?? rawClose) * scale, 4),
        close: roundTo(close, 4),
        volume: Math.max(0, Math.round(asFiniteNumber(q.volume) ?? 0)),
      });
    }

    const points = Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
    if (points.length < 2) {
      throw new Error(`Insufficient history points for ${normalized}`);
    }

    const payload: CachedSeriesPayload = { currency, points };
    await writeCache('history', cacheKey, payload);
    return buildSlicedHistoryResponse(normalized, range, payload, 'live', false);
  } catch {
    if (cached.stale && cached.stale.points.length >= 2) {
      return buildSlicedHistoryResponse(normalized, range, cached.stale, 'cache', true);
    }

    // Honest unavailable state — NEVER fabricate synthetic prices for live/production charts!
    return {
      ticker: normalized,
      range,
      currency: fallbackCurrency.toUpperCase(),
      points: [],
      startDate: null,
      endDate: null,
      totalChangePct: null,
      cagrPct: null,
      source: 'unavailable',
      isStale: true,
    };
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
    Canada: 'Canada',
    Australia: 'Australia',
    Japan: 'Japan',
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
  const upper = ticker.toUpperCase();
  if (upper.endsWith('.OL')) return 'OSE';
  if (upper.endsWith('.ST')) return 'STO';
  if (upper.endsWith('.CO')) return 'CPH';
  if (upper.endsWith('.HE')) return 'HEL';
  if (upper.endsWith('.TO')) return 'TSX';
  if (upper.endsWith('.V')) return 'TSXV';
  if (upper.endsWith('.DE')) return 'XETRA';
  if (upper.endsWith('.AS')) return 'AMS';
  if (upper.endsWith('.L')) return 'LSE';
  if (upper.endsWith('.SW')) return 'SIX';
  if (upper.endsWith('.AX')) return 'ASX';
  if (upper.endsWith('.T')) return 'TSE';
  if (upper.endsWith('.PA')) return 'EPA';

  const ex = (rawExchange ?? '').trim().toUpperCase();
  if (ex === 'NMS' || ex === 'NGM' || ex === 'NCM' || ex.includes('NASDAQ')) return 'NASDAQ';
  if (ex === 'NYQ' || ex === 'ASE' || ex.includes('NYSE')) return 'NYSE';
  if (ex === 'OSL' || ex === 'OSE' || ex.includes('OSLO')) return 'OSE';
  if (ex === 'STO' || ex.includes('STOCKHOLM')) return 'STO';
  if (ex === 'CPH' || ex.includes('COPENHAGEN')) return 'CPH';
  if (ex === 'TOR' || ex === 'TSX' || ex.includes('TORONTO')) return 'TSX';
  if (ex === 'GER' || ex === 'XETRA' || ex === 'FRA') return 'XETRA';
  if (ex === 'AMS' || ex.includes('AMSTERDAM')) return 'AMS';
  if (ex === 'LSE' || ex === 'LON' || ex.includes('LONDON')) return 'LSE';
  if (ex === 'EBS' || ex === 'SIX' || ex.includes('SWISS')) return 'SIX';
  return rawExchange ?? '';
}

function inferCurrencyFromTickerAndExchange(ticker: string, exchange: string, fallback?: string): string {
  if (fallback && fallback.trim().length >= 3) {
    return fallback.trim().toUpperCase();
  }
  const upper = ticker.toUpperCase();
  if (upper.endsWith('.OL')) return 'NOK';
  if (upper.endsWith('.ST')) return 'SEK';
  if (upper.endsWith('.CO')) return 'DKK';
  if (upper.endsWith('.TO') || upper.endsWith('.V')) return 'CAD';
  if (upper.endsWith('.DE') || upper.endsWith('.AS') || upper.endsWith('.PA') || upper.endsWith('.HE')) return 'EUR';
  if (upper.endsWith('.L')) return 'GBP';
  if (upper.endsWith('.SW')) return 'CHF';
  if (upper.endsWith('.AX')) return 'AUD';
  if (upper.endsWith('.T')) return 'JPY';
  const ex = exchange.toUpperCase();
  if (ex === 'OSE') return 'NOK';
  if (ex === 'STO') return 'SEK';
  if (ex === 'CPH') return 'DKK';
  if (ex === 'TSX' || ex === 'TSXV') return 'CAD';
  if (ex === 'XETRA' || ex === 'AMS' || ex === 'EPA') return 'EUR';
  if (ex === 'LSE') return 'GBP';
  if (ex === 'SIX') return 'CHF';
  if (ex === 'ASX') return 'AUD';
  if (ex === 'TSE') return 'JPY';
  return 'USD';
}

function inferCountryFromTicker(ticker: string, exchange: string): string {
  const upper = ticker.toUpperCase();
  if (upper.endsWith('.OL') || exchange === 'OSE') return 'Norge';
  if (upper.endsWith('.ST') || exchange === 'STO') return 'Sverige';
  if (upper.endsWith('.CO') || exchange === 'CPH') return 'Danmark';
  if (upper.endsWith('.HE') || exchange === 'HEL') return 'Finland';
  if (upper.endsWith('.TO') || upper.endsWith('.V') || exchange === 'TSX') return 'Canada';
  if (upper.endsWith('.DE') || exchange === 'XETRA') return 'Tyskland';
  if (upper.endsWith('.AS') || exchange === 'AMS') return 'Nederland';
  if (upper.endsWith('.L') || exchange === 'LSE') return 'Storbritannia';
  if (upper.endsWith('.SW') || exchange === 'SIX') return 'Sveits';
  if (upper.endsWith('.AX') || exchange === 'ASX') return 'Australia';
  if (upper.endsWith('.T') || exchange === 'TSE') return 'Japan';
  if (exchange === 'NASDAQ' || exchange === 'NYSE') return 'USA';
  return '';
}

const PRIMARY_EXCHANGE_CODES = new Set([
  'OSE',
  'STO',
  'CPH',
  'HEL',
  'TSX',
  'NASDAQ',
  'NYSE',
  'AMEX',
  'ARCA',
  'BATS',
  'XETRA',
  'AMS',
  'LSE',
  'SIX',
  'ASX',
  'TSE',
  'EPA',
  'ISE',
  'IR',
]);

const PRIMARY_SUFFIXES = [
  '.OL',
  '.ST',
  '.CO',
  '.HE',
  '.TO',
  '.DE',
  '.AS',
  '.L',
  '.SW',
  '.AX',
  '.T',
  '.PA',
  '.IR',
];

const OTC_EXCHANGE_MARKERS = ['PNK', 'OTC', 'OQX', 'OQB', 'GREY', 'YHD', 'OPR', 'OTHER OTC'];

const MARKET_US_RE = /\b(NYSE|NASDAQ|AMEX|ARCA|BATS|NEW YORK STOCK EXCHANGE|US|USA|NMS|NGM|NYQ|NCM|PCX)\b/i;
const MARKET_OSE_RE = /\b(OSE|OSL|XOSL|OSLO|OSLO BØRS|OSLO BORS|NO)\b/i;
const MARKET_STO_RE = /\b(STO|OSTO|XSTO|OMX\s*STO|NASDAQ\s*STO|STOCKHOLM|SE)\b/i;
const MARKET_CPH_RE = /\b(CPH|XCSE|COPENHAGEN|KØBENHAVN|DK)\b/i;
const MARKET_HEL_RE = /\b(HEL|XHEL|HELSINKI|FI)\b/i;
const MARKET_TSX_RE = /\b(TSX|TOR|XTSE|TORONTO|CA)\b/i;
const MARKET_XETRA_RE = /\b(XETRA|ETR|XETR|FRA|FRANKFURT|DE)\b/i;
const MARKET_AMS_RE = /\b(AMS|XAMS|AMSTERDAM|NL)\b/i;
const MARKET_LSE_RE = /\b(LSE|LON|XLON|LONDON|GB)\b/i;

export function inferAssetTypeFromQuoteType(quoteType?: string | null, name?: string | null): AssetType {
  const qt = (quoteType ?? '').trim().toUpperCase();
  if (qt === 'ETF' || qt === 'MUTUALFUND' || qt === 'INDEX') {
    return 'index_fund';
  }
  if (name && /\b(indeks|index\s+fund|ucits\s+etf|etf)\b/i.test(name)) {
    return 'index_fund';
  }
  return 'equity';
}

export function isPrimaryExchangeCandidate(ticker: string, exchange: string): boolean {
  const ex = exchange.trim().toUpperCase();
  if (OTC_EXCHANGE_MARKERS.some((m) => ex.includes(m))) {
    return false;
  }
  const upperTicker = ticker.trim().toUpperCase();
  if (PRIMARY_SUFFIXES.some((s) => upperTicker.endsWith(s))) {
    return true;
  }
  return PRIMARY_EXCHANGE_CODES.has(ex);
}

export interface RawSearchCandidate {
  ticker: string;
  name: string;
  exchange: string;
  currency?: string;
  quoteType: string;
  country?: string;
}

const CURATED_FALLBACK_COMPANIES: RawSearchCandidate[] = [
  { ticker: 'CSU.TO', name: 'Constellation Software Inc.', exchange: 'TSX', currency: 'CAD', quoteType: 'EQUITY', country: 'Canada' },
  { ticker: 'DNB.OL', name: 'DNB Bank ASA', exchange: 'OSE', currency: 'NOK', quoteType: 'EQUITY', country: 'Norge' },
  { ticker: 'EQNR.OL', name: 'Equinor ASA', exchange: 'OSE', currency: 'NOK', quoteType: 'EQUITY', country: 'Norge' },
  { ticker: 'KOG.OL', name: 'Kongsberg Gruppen ASA', exchange: 'OSE', currency: 'NOK', quoteType: 'EQUITY', country: 'Norge' },
  { ticker: 'NHY.OL', name: 'Norsk Hydro ASA', exchange: 'OSE', currency: 'NOK', quoteType: 'EQUITY', country: 'Norge' },
  { ticker: 'MOWI.OL', name: 'Mowi ASA', exchange: 'OSE', currency: 'NOK', quoteType: 'EQUITY', country: 'Norge' },
  { ticker: 'ORK.OL', name: 'Orkla ASA', exchange: 'OSE', currency: 'NOK', quoteType: 'EQUITY', country: 'Norge' },
  { ticker: 'TEL.OL', name: 'Telenor ASA', exchange: 'OSE', currency: 'NOK', quoteType: 'EQUITY', country: 'Norge' },
  { ticker: 'STB.OL', name: 'Storebrand ASA', exchange: 'OSE', currency: 'NOK', quoteType: 'EQUITY', country: 'Norge' },
  { ticker: 'YAR.OL', name: 'Yara International ASA', exchange: 'OSE', currency: 'NOK', quoteType: 'EQUITY', country: 'Norge' },
  { ticker: 'EVO.ST', name: 'Evolution AB', exchange: 'STO', currency: 'SEK', quoteType: 'EQUITY', country: 'Sverige' },
  { ticker: 'NOVO-B.CO', name: 'Novo Nordisk A/S', exchange: 'CPH', currency: 'DKK', quoteType: 'EQUITY', country: 'Danmark' },
  { ticker: 'ASML.AS', name: 'ASML Holding N.V.', exchange: 'AMS', currency: 'EUR', quoteType: 'EQUITY', country: 'Nederland' },
  { ticker: 'MSFT', name: 'Microsoft Corporation', exchange: 'NASDAQ', currency: 'USD', quoteType: 'EQUITY', country: 'USA' },
  { ticker: 'AAPL', name: 'Apple Inc.', exchange: 'NASDAQ', currency: 'USD', quoteType: 'EQUITY', country: 'USA' },
  { ticker: 'GOOGL', name: 'Alphabet Inc.', exchange: 'NASDAQ', currency: 'USD', quoteType: 'EQUITY', country: 'USA' },
  { ticker: 'AMZN', name: 'Amazon.com, Inc.', exchange: 'NASDAQ', currency: 'USD', quoteType: 'EQUITY', country: 'USA' },
  { ticker: 'NVDA', name: 'NVIDIA Corporation', exchange: 'NASDAQ', currency: 'USD', quoteType: 'EQUITY', country: 'USA' },
  { ticker: 'BRK-B', name: 'Berkshire Hathaway Inc.', exchange: 'NYSE', currency: 'USD', quoteType: 'EQUITY', country: 'USA' },
  { ticker: 'SAP.DE', name: 'SAP SE', exchange: 'XETRA', currency: 'EUR', quoteType: 'EQUITY', country: 'Tyskland' },
  { ticker: 'NESN.SW', name: 'Nestlé S.A.', exchange: 'SIX', currency: 'CHF', quoteType: 'EQUITY', country: 'Sveits' },
  { ticker: 'AZN.L', name: 'AstraZeneca PLC', exchange: 'LSE', currency: 'GBP', quoteType: 'EQUITY', country: 'Storbritannia' },
  { ticker: 'BHP.AX', name: 'BHP Group Limited', exchange: 'ASX', currency: 'AUD', quoteType: 'EQUITY', country: 'Australia' },
  { ticker: '7203.T', name: 'Toyota Motor Corporation', exchange: 'TSE', currency: 'JPY', quoteType: 'EQUITY', country: 'Japan' },
];

/**
 * Deterministically ranks company search results, prioritizing primary exchanges
 * (OSE, STO, CPH, TSX, NASDAQ, NYSE, XETRA, AMS, LSE) ahead of OTC/pink sheets
 * and boosting exact/prefix matches on ticker base (e.g. `CSU` -> `CSU.TO` ahead of `CNSWF`).
 */
export function rankCompanySearchCandidates(
  candidates: RawSearchCandidate[],
  query: string,
  existingTickers: string[] = []
): CompanySearchResult[] {
  const qUpper = query.trim().toUpperCase();
  const qLower = query.trim().toLowerCase();
  const existingSet = new Set(existingTickers.map((t) => t.toUpperCase()));

  const deduped = new Map<string, { item: CompanySearchResult; score: number }>();

  for (const raw of candidates) {
    const ticker = raw.ticker.trim().toUpperCase();
    if (!ticker) continue;
    const quoteType = (raw.quoteType || 'EQUITY').toUpperCase();
    if (quoteType !== 'EQUITY' && quoteType !== 'ETF' && quoteType !== 'MUTUALFUND') continue;

    const exchange = inferExchangeCode(ticker, raw.exchange);
    const currency = inferCurrencyFromTickerAndExchange(ticker, exchange, raw.currency);
    const country = raw.country || inferCountryFromTicker(ticker, exchange) || undefined;
    const isPrimary =
      isPrimaryExchangeCandidate(ticker, raw.exchange || exchange) ||
      (quoteType === 'MUTUALFUND' && (ticker.endsWith('.IR') || raw.exchange.toUpperCase() === 'ISE'));
    const assetType = inferAssetTypeFromQuoteType(quoteType, raw.name);
    const name = raw.name.trim() || ticker;
    const nameLower = name.toLowerCase();
    const baseTicker = ticker.includes('.') ? ticker.split('.')[0] : ticker;

    let score = 0;

    // 1. Exchange quality: strongly prefer primary regulated exchanges over OTC/PNK
    if (isPrimary) {
      score += 45;
    } else if (
      OTC_EXCHANGE_MARKERS.some((m) => (raw.exchange || '').toUpperCase().includes(m)) ||
      (/^[A-Z]{5}$/.test(ticker) && (ticker.endsWith('F') || ticker.endsWith('Y')))
    ) {
      score -= 55;
    }

    // 2. Ticker & name match precision
    if (ticker === qUpper) {
      score += 110;
    } else if (baseTicker === qUpper) {
      score += 100; // e.g. "CSU" -> "CSU.TO" or "EQNR" -> "EQNR.OL"
    } else if (ticker.startsWith(qUpper)) {
      score += 60;
    } else if (nameLower.startsWith(qLower)) {
      score += 50;
    } else if (nameLower.split(/[\s.,/-]+/).some((w) => w.startsWith(qLower))) {
      score += 38;
    } else if (nameLower.includes(qLower) || ticker.includes(qUpper)) {
      score += 20;
    }

    // 3. Nordic / major home-market tie-breaker when base matches
    if (ticker.endsWith('.OL')) score += 6;
    if (quoteType === 'EQUITY') score += 8;
    else if (quoteType === 'ETF' || quoteType === 'MUTUALFUND') score += 5;

    const result: CompanySearchResult = {
      ticker,
      name,
      exchange,
      currency,
      quoteType,
      assetType,
      country,
      alreadyExists: existingSet.has(ticker),
      isPrimaryExchange: isPrimary,
    };

    const prev = deduped.get(ticker);
    if (!prev || score > prev.score) {
      deduped.set(ticker, { item: result, score });
    }
  }

  return Array.from(deduped.values())
    .sort((a, b) => b.score - a.score || a.item.ticker.localeCompare(b.item.ticker))
    .map((entry) => entry.item)
    .slice(0, 8);
}

/**
 * Strips trailing single-letter share class suffix for cleaner Yahoo name search (#28):
 * - "Alphabet A" -> "Alphabet"
 * - "Berkshire Hathaway B" -> "Berkshire Hathaway"
 * - "Novo Nordisk B" -> "Novo Nordisk"
 * - "Alphabet Inc. Class A" -> "Alphabet Inc."
 */
export function stripTrailingShareClass(rawName: string): string {
  const trimmed = rawName.trim();
  const stripped = trimmed.replace(/\s+(?:class\s+)?[A-D]$/i, '').trim();
  return stripped.length >= 3 ? stripped : trimmed;
}

/**
 * Pure price-validation filter for ticker candidates (#28):
 * When `lastPriceHint > 0`, rejects any candidate whose live price deviates > 50%
 * from `lastPriceHint` (e.g. rejects $25 `GMIX` vs $292 `GOOGL`), picking the first
 * highest-ranked candidate whose currency & live price match within ±50%.
 */
export function selectPriceValidatedCandidate(
  candidates: Array<{ ticker: string; price: number | null; currency?: string }>,
  lastPriceHint?: number | null,
  expectedCurrency?: string
): string | null {
  if (candidates.length === 0) return null;
  if (!lastPriceHint || !Number.isFinite(lastPriceHint) || lastPriceHint <= 0) {
    return candidates[0].ticker;
  }

  const targetCur = expectedCurrency?.trim().toUpperCase() || '';
  for (const cand of candidates) {
    if (cand.price === null || !Number.isFinite(cand.price) || cand.price <= 0) continue;
    if (targetCur && cand.currency && cand.currency.trim().toUpperCase() !== targetCur) {
      continue;
    }
    const deviation = Math.abs(cand.price - lastPriceHint) / lastPriceHint;
    if (deviation <= 0.5) {
      return cand.ticker;
    }
  }
  return null;
}

/**
 * Resolves a Yahoo Finance ticker from an ISIN (preferred), full security name, or share-class-stripped
 * name, with exchange/currency ranking and optional `lastPriceHint` sanity validation (#28).
 * Returns `null` if offline or not found.
 */
export async function resolveTickerByIsinOrName(
  isin: string,
  rawName: string,
  currency?: string,
  market?: string,
  lastPriceHint?: number | null
): Promise<string | null> {
  const cleanIsin = isin.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const cleanName = rawName.trim();
  const upperCurrency = currency?.trim().toUpperCase() || '';
  const upperMarket = market?.trim().toUpperCase() || '';
  const priceBucket =
    lastPriceHint && Number.isFinite(lastPriceHint) && lastPriceHint > 0
      ? Math.round(lastPriceHint)
      : 0;

  const cacheKey = `isin_v4_${cleanIsin || cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${upperCurrency}_${upperMarket}_${priceBucket}`;
  const cached = await readCache<{ ticker: string | null }>('lookup', cacheKey, LOOKUP_TTL_MS);
  if (cached.fresh) {
    return cached.fresh.ticker;
  }

  const isExplicitNonUsMarket =
    MARKET_OSE_RE.test(upperMarket) ||
    MARKET_STO_RE.test(upperMarket) ||
    MARKET_CPH_RE.test(upperMarket) ||
    MARKET_HEL_RE.test(upperMarket) ||
    MARKET_TSX_RE.test(upperMarket) ||
    MARKET_XETRA_RE.test(upperMarket) ||
    MARKET_AMS_RE.test(upperMarket) ||
    MARKET_LSE_RE.test(upperMarket);

  const isUsMarket =
    !isExplicitNonUsMarket &&
    (MARKET_US_RE.test(upperMarket) ||
      cleanIsin.startsWith('US') ||
      upperCurrency === 'USD');

  const isUcitsFundIsin = cleanIsin.startsWith('IE') || cleanIsin.startsWith('LU');
  const isExplicitStockExchange =
    Boolean(upperMarket) && !isUcitsFundIsin && !/\b(indeks|index|fond|fund|ucits|etf)\b/i.test(cleanName);

  const hintSuffix = (() => {
    if (isUsMarket || isUcitsFundIsin) return '';
    if (MARKET_OSE_RE.test(upperMarket) || cleanIsin.startsWith('NO') || (!upperMarket && upperCurrency === 'NOK')) return '.OL';
    if (MARKET_STO_RE.test(upperMarket) || cleanIsin.startsWith('SE') || (!upperMarket && upperCurrency === 'SEK')) return '.ST';
    if (MARKET_CPH_RE.test(upperMarket) || cleanIsin.startsWith('DK') || (!upperMarket && upperCurrency === 'DKK')) return '.CO';
    if (MARKET_HEL_RE.test(upperMarket) || cleanIsin.startsWith('FI')) return '.HE';
    if (MARKET_TSX_RE.test(upperMarket) || cleanIsin.startsWith('CA') || (!upperMarket && upperCurrency === 'CAD')) return '.TO';
    if (MARKET_XETRA_RE.test(upperMarket) || cleanIsin.startsWith('DE')) return '.DE';
    if (MARKET_AMS_RE.test(upperMarket) || cleanIsin.startsWith('NL')) return '.AS';
    if (MARKET_LSE_RE.test(upperMarket) || cleanIsin.startsWith('GB') || (!upperMarket && upperCurrency === 'GBP')) return '.L';
    return '';
  })();

  const rankCandidatesForRow = (
    candidates: RawSearchCandidate[],
    queryHint: string
  ): CompanySearchResult[] => {
    if (candidates.length === 0) return [];

    // Filter out MUTUALFUND noise (e.g. GMIX) when Nordnet explicitly reports a regulated stock exchange
    const filteredCandidates = isExplicitStockExchange
      ? candidates.filter((c) => (c.quoteType ?? 'EQUITY').toUpperCase() !== 'MUTUALFUND')
      : candidates;
    const pool = filteredCandidates.length > 0 ? filteredCandidates : candidates;

    const ranked = rankCompanySearchCandidates(pool, queryHint, []);
    if (ranked.length === 0) return [];

    // Re-order according to market/ISIN/currency/share-class fit while keeping top alternatives for price validation
    const scoreFit = (r: CompanySearchResult): number => {
      let s = 0;
      if (isUsMarket && !r.ticker.includes('.') && r.isPrimaryExchange) s += 100;
      if (isUcitsFundIsin && (r.quoteType === 'MUTUALFUND' || r.quoteType === 'ETF' || r.ticker.endsWith('.IR'))) s += 100;
      if (hintSuffix && r.ticker.toUpperCase().endsWith(hintSuffix)) s += 95;
      if (r.quoteType === 'MUTUALFUND' && cleanIsin.length === 12 && !isExplicitStockExchange) s += 50;
      if (upperCurrency && r.currency.toUpperCase() === upperCurrency && r.isPrimaryExchange) s += 45;
      if (r.quoteType === 'EQUITY' && !isUcitsFundIsin) s += 20;
      // Share-class tie-breakers: "Alphabet A" -> GOOGL, "Novo Nordisk B" -> NOVO-B.CO, "Volvo B" -> VOLV-B.ST
      if (/\bA$/i.test(cleanName)) {
        if (r.ticker === 'GOOGL' || /-A\./.test(r.ticker)) s += 25;
      }
      if (/\bB$/i.test(cleanName)) {
        if (/-B\./.test(r.ticker) || r.ticker.endsWith('-B')) s += 25;
      }
      if (/\bC$/i.test(cleanName)) {
        if (r.ticker === 'GOOG' || /-C\./.test(r.ticker)) s += 25;
      }
      return s;
    };

    return [...ranked].sort((a, b) => scoreFit(b) - scoreFit(a));
  };

  const validateAgainstPriceHint = async (
    ordered: CompanySearchResult[]
  ): Promise<string | null> => {
    if (ordered.length === 0) return null;
    if (!lastPriceHint || !Number.isFinite(lastPriceHint) || lastPriceHint <= 0) {
      return ordered[0].ticker;
    }

    const top = ordered.slice(0, 4);
    const quoteEntries = await Promise.all(
      top.map(async (cand) => {
        const q = await getQuote(cand.ticker, null, cand.currency);
        const livePrice =
          (q.source === 'live' || q.source === 'cache') && q.price !== null && q.price > 0
            ? q.price
            : null;
        return {
          ticker: cand.ticker,
          price: livePrice,
          currency: q.currency || cand.currency,
        };
      })
    );

    // If Yahoo gave us live quotes, strictly enforce ±50% price sanity check (#28)!
    const anyLive = quoteEntries.some((e) => e.price !== null);
    if (!anyLive) {
      return ordered[0].ticker;
    }
    return selectPriceValidatedCandidate(quoteEntries, lastPriceHint, upperCurrency || undefined);
  };

  try {
    const client = getYahooClient();
    const collectedFallbackCandidates: CompanySearchResult[] = [];

    // 1. Try ISIN search
    if (/^[A-Z]{2}[A-Z0-9]{10}$/.test(cleanIsin)) {
      const res = await withTimeout(client.search(cleanIsin, { quotesCount: 6, newsCount: 0 }));
      const candidates: RawSearchCandidate[] = (res?.quotes ?? [])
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
            currency?: string;
          };
          return {
            ticker: rec.symbol.toUpperCase(),
            name: rec.longname ?? rec.shortname ?? rec.symbol,
            exchange: rec.exchDisp ?? rec.exchange ?? '',
            currency: rec.currency,
            quoteType: rec.quoteType ?? 'EQUITY',
          };
        });

      const ordered = rankCandidatesForRow(candidates, cleanName || cleanIsin);
      collectedFallbackCandidates.push(...ordered);
      const validated = await validateAgainstPriceHint(ordered);
      if (validated) {
        await writeCache('lookup', cacheKey, { ticker: validated });
        return validated;
      }
    }

    // 2. Try full name, then share-class-stripped name (e.g. "Alphabet A" -> "Alphabet")
    const strippedName = stripTrailingShareClass(cleanName);
    const nameQueries = Array.from(
      new Set([cleanName, strippedName].filter((q) => q.length > 0))
    );

    for (const qName of nameQueries) {
      const searchRes = await searchCompanies(qName, []);
      if (searchRes.results.length > 0) {
        const ordered = rankCandidatesForRow(
          searchRes.results.map((r) => ({
            ticker: r.ticker,
            name: r.name,
            exchange: r.exchange,
            currency: r.currency,
            quoteType: r.quoteType,
            country: r.country,
          })),
          qName
        );
        collectedFallbackCandidates.push(...ordered);
        const validated = await validateAgainstPriceHint(ordered);
        if (validated) {
          await writeCache('lookup', cacheKey, { ticker: validated });
          return validated;
        }
      }
    }

    // If no candidate passed ±50% price check (e.g. synthetic/historical test price on NOVO-B.CO),
    // still prefer an exact verified primary EQUITY match for the expected exchange/currency
    // rather than falling back to a nonexistent offline guess like "NOVO.CO" — while NEVER picking a MUTUALFUND like GMIX!
    const verifiedEquityFallback = collectedFallbackCandidates.find(
      (c) =>
        c.quoteType === 'EQUITY' &&
        c.isPrimaryExchange &&
        (!hintSuffix || c.ticker.toUpperCase().endsWith(hintSuffix)) &&
        (!upperCurrency || c.currency.toUpperCase() === upperCurrency)
    );
    if (verifiedEquityFallback) {
      await writeCache('lookup', cacheKey, { ticker: verifiedEquityFallback.ticker });
      return verifiedEquityFallback.ticker;
    }

    if (!lastPriceHint && collectedFallbackCandidates[0]) {
      const fallbackTicker = collectedFallbackCandidates[0].ticker;
      await writeCache('lookup', cacheKey, { ticker: fallbackTicker });
      return fallbackTicker;
    }
  } catch {
    // Offline fallback: return stale cache if available
    if (cached.stale) {
      return cached.stale.ticker;
    }
  }

  return null;
}

/**
 * Lightweight keyless company autocomplete search (`GET /api/companies/search?q=...`).
 * Uses Yahoo Finance Search cached in `.cache/search/` with deterministic offline fallback.
 */
export async function searchCompanies(
  query: string,
  existingTickers: string[] = [],
  localCompanies: CompanyConfig[] = []
): Promise<CompanySearchResponse> {
  const trimmed = query.trim();
  if (!trimmed) {
    return {
      query: '',
      results: [],
      source: 'cache',
      isStale: false,
    };
  }

  const cacheKey = `search_${trimmed.toLowerCase()}`;
  const cached = await readCache<CompanySearchResult[]>('search', cacheKey, SEARCH_TTL_MS);
  const existingSet = new Set(existingTickers.map((t) => t.toUpperCase()));

  if (cached.fresh) {
    return {
      query: trimmed,
      results: cached.fresh.map((r) => ({
        ...r,
        alreadyExists: existingSet.has(r.ticker.toUpperCase()),
      })),
      source: 'cache',
      isStale: false,
    };
  }

  const localCandidates: RawSearchCandidate[] = localCompanies.map((c) => ({
    ticker: c.ticker,
    name: c.name,
    exchange: c.exchange,
    currency: c.currency,
    quoteType: 'EQUITY',
    country: c.country,
  }));

  try {
    const client = getYahooClient();
    const searchRes = await withTimeout(client.search(trimmed, { quotesCount: 14, newsCount: 0 }));
    const liveCandidates: RawSearchCandidate[] = (searchRes?.quotes ?? [])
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
          currency?: string;
        };
        return {
          ticker: rec.symbol.toUpperCase(),
          name: rec.longname ?? rec.shortname ?? rec.symbol,
          exchange: rec.exchDisp ?? rec.exchange ?? '',
          currency: rec.currency,
          quoteType: rec.quoteType ?? 'EQUITY',
        };
      });

    // Include matching local companies so user's own stocks always appear cleanly
    const qLower = trimmed.toLowerCase();
    const matchingLocal = localCandidates.filter(
      (c) => c.ticker.toLowerCase().includes(qLower) || c.name.toLowerCase().includes(qLower)
    );

    const ranked = rankCompanySearchCandidates(
      [...liveCandidates, ...matchingLocal],
      trimmed,
      existingTickers
    );

    if (ranked.length > 0) {
      await writeCache('search', cacheKey, ranked);
      return {
        query: trimmed,
        results: ranked,
        source: 'live',
        isStale: false,
      };
    }
  } catch {
    // Fall through to stale cache or curated offline fallback
  }

  if (cached.stale && cached.stale.length > 0) {
    return {
      query: trimmed,
      results: cached.stale.map((r) => ({
        ...r,
        alreadyExists: existingSet.has(r.ticker.toUpperCase()),
      })),
      source: 'cache',
      isStale: true,
    };
  }

  const qLower = trimmed.toLowerCase();
  const offlinePool = [...localCandidates, ...CURATED_FALLBACK_COMPANIES].filter(
    (c) =>
      c.ticker.toLowerCase().includes(qLower) ||
      c.name.toLowerCase().includes(qLower) ||
      c.exchange.toLowerCase().includes(qLower)
  );

  return {
    query: trimmed,
    results: rankCompanySearchCandidates(offlinePool, trimmed, existingTickers),
    source: 'fallback',
    isStale: true,
  };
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

  const cacheKey = `lookup_v2_${upperQuery}`;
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

    // 1. Use smart primary-exchange ranked search so e.g. "CSU" resolves to "CSU.TO" instead of OTC/failing
    const searchResult = await searchCompanies(trimmed, existingTickers);
    const rankedMatches = searchResult.results;
    const suggestions: CompanyLookupSuggestion[] = rankedMatches.slice(0, 6).map((r) => ({
      ticker: r.ticker,
      name: r.name,
      exchange: r.exchange,
      quoteType: r.quoteType,
    }));

    let candidateTicker = upperQuery;
    if (upperQuery.includes('.')) {
      candidateTicker = upperQuery;
    } else {
      const exactPrimary = rankedMatches.find(
        (m) => m.ticker === upperQuery && m.isPrimaryExchange
      );
      const basePrimary = rankedMatches.find(
        (m) => m.ticker.split('.')[0] === upperQuery && m.isPrimaryExchange
      );
      const topPrimary = rankedMatches.find((m) => m.isPrimaryExchange);

      if (exactPrimary) {
        candidateTicker = exactPrimary.ticker;
      } else if (basePrimary) {
        candidateTicker = basePrimary.ticker;
      } else if (topPrimary) {
        candidateTicker = topPrimary.ticker;
      } else if (rankedMatches[0]) {
        candidateTicker = rankedMatches[0].ticker;
      }
    }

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
    const exchange = inferExchangeCode(ticker, priceMod?.exchange ?? quote?.exchange ?? undefined);
    const quoteTypeRaw =
      (priceMod as unknown as { quoteType?: string })?.quoteType ??
      rankedMatches.find((m) => m.ticker === ticker)?.quoteType ??
      'EQUITY';
    const rawLongName = priceMod?.longName?.trim() || '';
    const rawShortName = priceMod?.shortName?.trim() || '';
    const quoteName = quote?.name?.trim() || '';
    const resolvedName =
      (rawLongName && rawLongName.toUpperCase() !== ticker ? rawLongName : '') ||
      (rawShortName && rawShortName.toUpperCase() !== ticker ? rawShortName : '') ||
      (quoteName && quoteName.toUpperCase() !== ticker ? quoteName : '') ||
      rawLongName ||
      rawShortName ||
      ticker;
    const assetType = inferAssetTypeFromQuoteType(quoteTypeRaw, resolvedName);
    const { currency: normalizedCurrency } = normalizeYahooCurrencyAndScale(
      priceMod?.currency ?? quote?.currency,
      ''
    );
    const result: CompanyLookupResult = {
      query: trimmed,
      found: true,
      alreadyExists: existingSet.has(ticker),
      company: {
        ticker,
        name: resolvedName,
        exchange,
        currency: inferCurrencyFromTickerAndExchange(
          ticker,
          exchange,
          normalizedCurrency || undefined
        ),
        sector:
          assetType === 'index_fund' && !profile?.sector
            ? 'Indeksfond'
            : mapYahooSectorToNorwegian(profile?.sector),
        country:
          mapYahooCountryToNorwegian(profile?.country) || inferCountryFromTicker(ticker, exchange),
        asset_type: assetType,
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
// Dividend Market History (Yahoo Finance chart events + summaryDetail, cached)
// ============================================================================

export async function getDividendMarketHistory(
  ticker: string,
  fallbackCurrency = 'NOK'
): Promise<DividendMarketHistory> {
  const normalized = ticker.trim().toUpperCase();
  const cacheKey = `div_v3_${normalized}`;
  const cached = await readCache<DividendMarketHistory>('dividends', cacheKey, DIVIDEND_TTL_MS);

  if (cached.fresh) {
    return {
      ...cached.fresh,
      source: 'cache',
      isStale: false,
    };
  }

  try {
    const client = getYahooClient();
    const now = new Date();
    const sixYearsAgo = new Date(now.getTime());
    sixYearsAgo.setFullYear(sixYearsAgo.getFullYear() - 6);

    const [chartRes, summaryRes] = await Promise.allSettled([
      withTimeout(
        client.chart(normalized, {
          period1: sixYearsAgo,
          period2: now,
          interval: '1mo',
          events: 'div',
        })
      ),
      withTimeout(
        client.quoteSummary(normalized, {
          modules: ['summaryDetail', 'calendarEvents'],
        })
      ),
    ]);

    const chart = chartRes.status === 'fulfilled' ? chartRes.value : null;
    const summary = summaryRes.status === 'fulfilled' ? summaryRes.value : null;

    if (!chart && !summary) {
      throw new Error(`No dividend data returned for ${normalized}`);
    }

    const summaryDetail = summary?.summaryDetail;
    const summaryCurrency = (summaryDetail as unknown as { currency?: string })?.currency;
    const { currency, scale } = normalizeYahooCurrencyAndScale(
      chart?.meta?.currency ?? summaryCurrency,
      fallbackCurrency
    );
    const rawDivEvents = chart?.events?.dividends ?? [];
    const events: MarketDividendEvent[] = [];

    for (const ev of rawDivEvents) {
      const amount = asFiniteNumber(ev.amount);
      if (amount === null || amount <= 0 || !ev.date) continue;
      const exDate =
        ev.date instanceof Date
          ? ev.date.toISOString().slice(0, 10)
          : new Date(ev.date).toISOString().slice(0, 10);
      events.push({
        exDate,
        payDate: null,
        amount: roundTo(amount * scale, 4),
        currency,
        isExtraordinary: false,
        source: 'market',
      });
    }

    events.sort((a, b) => a.exDate.localeCompare(b.exDate));

    const calendar = summary?.calendarEvents;

    const toIsoOrNull = (val: unknown): string | null => {
      if (!val) return null;
      if (val instanceof Date) return val.toISOString().slice(0, 10);
      if (typeof val === 'string' || typeof val === 'number') {
        const d = new Date(val);
        return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
      }
      return null;
    };

    const nextExDate =
      toIsoOrNull(calendar?.exDividendDate) ?? toIsoOrNull(summaryDetail?.exDividendDate);
    const nextPayDate = toIsoOrNull(calendar?.dividendDate);

    const rawForwardDps = asFiniteNumber(summaryDetail?.dividendRate);
    const rawTrailingDps = asFiniteNumber(summaryDetail?.trailingAnnualDividendRate);

    // v1.5: On minor-unit exchanges like London (GBp), chart.events.dividends are in pence (×0.01 -> GBP),
    // whereas summaryDetail.dividendRate / trailingAnnualDividendRate are often ALREADY in GBP (e.g. BATS.L: 2.45)!
    const oneYearAgoIso = new Date(now.getTime() - 385 * 86_400_000).toISOString().slice(0, 10);
    const scaledRecentSum = events
      .filter((e) => e.exDate >= oneYearAgoIso)
      .reduce((sum, e) => sum + e.amount, 0);

    const scaleSummaryRate = (rawRate: number | null): number | null => {
      if (rawRate === null) return null;
      if (scale === 1) return roundTo(rawRate, 4);
      const scaled = rawRate * scale;
      if (
        scaledRecentSum > 0 &&
        rawRate >= scaledRecentSum * 0.2 &&
        rawRate <= scaledRecentSum * 5 &&
        scaled < scaledRecentSum * 0.1
      ) {
        return roundTo(rawRate, 4);
      }
      return roundTo(scaled, 4);
    };

    const result: DividendMarketHistory = {
      ticker: normalized,
      currency,
      forwardAnnualDps: scaleSummaryRate(rawForwardDps),
      trailingAnnualDps: scaleSummaryRate(rawTrailingDps),
      nextExDate,
      nextPayDate,
      events,
      source: 'live',
      isStale: false,
    };

    await writeCache('dividends', cacheKey, result);
    return result;
  } catch {
    if (cached.stale) {
      return {
        ...cached.stale,
        source: 'cache',
        isStale: true,
      };
    }

    return {
      ticker: normalized,
      currency: fallbackCurrency.toUpperCase(),
      forwardAnnualDps: null,
      trailingAnnualDps: null,
      nextExDate: null,
      nextPayDate: null,
      events: [],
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
  if (isNewsWeb) {
    if (
      combined.includes('meldepliktig') ||
      combined.includes('primærinnsider') ||
      combined.includes('innside') ||
      combined.includes('mandatory notification') ||
      combined.includes('pdmr') ||
      combined.includes('trade by primary insider')
    ) {
      return 'insider';
    }
    return 'regulatory';
  }
  // Yahoo Finance RSS / general media feeds: NEVER mark blog/clickbait articles as 'regulatory' (Børsmelding)!
  if (
    /\b(form\s*4|sec\s+filing|primary\s+insider|pdmr|meldepliktig)\b/i.test(combined) &&
    !combined.includes('insider monkey')
  ) {
    return 'insider';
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

const KNOWN_TICKER_NEWS_ALIASES: Record<string, string[]> = {
  'NOVO-B.CO': ['NVO', 'NOVO', 'NOVO NORDISK'],
  'BATS.L': ['BTI', 'BATS', 'BRITISH AMERICAN TOBACCO'],
  BTI: ['BTI', 'BATS', 'BRITISH AMERICAN TOBACCO'],
  GOOGL: ['GOOGL', 'GOOG', 'ALPHABET', 'GOOGLE'],
  GOOG: ['GOOG', 'GOOGL', 'ALPHABET', 'GOOGLE'],
  'BOUV.OL': ['BOUV', 'BOUVET'],
  'EQNR.OL': ['EQNR', 'EQUINOR'],
  'KOG.OL': ['KOG', 'KONGSBERG'],
  'EVO.ST': ['EVO', 'EVVTY', 'EVOLUTION'],
  'HEM.ST': ['HEM', 'HEMNET'],
  'BRK-B': ['BRK', 'BERKSHIRE'],
  'CNQ.TO': ['CNQ', 'CANADIAN NATURAL'],
  'CNR.TO': ['CNR', 'CNI', 'CANADIAN NATIONAL'],
  'ATD.TO': ['ATD', 'COUCHE-TARD', 'ALIMENTATION'],
  'CSU.TO': ['CSU', 'CONSTELLATION SOFTWARE'],
  V: ['VISA'],
  MO: ['ALTRIA'],
  MCD: ['MCDONALD', "MCDONALD'S"],
  UNH: ['UNITEDHEALTH'],
  HSY: ['HERSHEY'],
  AWK: ['AMERICAN WATER'],
  VRSN: ['VERISIGN'],
  ADBE: ['ADOBE'],
  CPRT: ['COPART'],
  HESM: ['HESS MIDSTREAM'],
  MSFT: ['MICROSOFT'],
};

const COMPANY_NAME_STOPWORDS = new Set([
  'asa',
  'as',
  'ab',
  'a/s',
  'inc',
  'corp',
  'corporation',
  'company',
  'co',
  'group',
  'holding',
  'holdings',
  'lp',
  'llc',
  'ltd',
  'limited',
  'plc',
  'nv',
  'sa',
  'se',
  'ag',
  'class',
  'the',
  'and',
  'for',
  'of',
  'adr',
  'common',
  'stock',
  'shares',
  'publ',
  'global',
]);

function escapeRegexLiteral(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Verifies that a fetched news/RSS article actually mentions the company it was filed under (v1.5).
 * Prevents unrelated Yahoo Finance peer-ticker articles (e.g. "What HIMS Stock Needs..." under NOVO-B.CO).
 * Official NewsWeb (Oslo Børs) filings for the exact issuer are always accepted.
 */
export function isNewsItemRelevantToCompany(
  item: Pick<NewsItem, 'title' | 'summary' | 'source' | 'category'>,
  company: Pick<CompanyConfig, 'ticker' | 'name' | 'newsweb_issuer'>
): boolean {
  const srcLower = item.source.toLowerCase();
  if (srcLower.includes('newsweb') || srcLower.includes('oslo børs')) {
    return true;
  }

  const text = `${item.title} ${item.summary}`;
  const textLower = text.toLowerCase();
  const upperTicker = company.ticker.trim().toUpperCase();
  const baseTicker = upperTicker.split('.')[0];
  const rootTicker = baseTicker.split('-')[0];

  const symbolTokens = new Set<string>([upperTicker, baseTicker, rootTicker]);
  if (company.newsweb_issuer?.trim()) {
    symbolTokens.add(company.newsweb_issuer.trim().toUpperCase());
  }

  const aliasEntries = KNOWN_TICKER_NEWS_ALIASES[upperTicker] ?? [];
  const nameTokens = new Set<string>();

  for (const alias of aliasEntries) {
    if (/^[A-Z0-9.-]{1,6}$/.test(alias)) {
      symbolTokens.add(alias);
    } else {
      nameTokens.add(alias.toLowerCase());
    }
  }

  // Extract meaningful words from company name (excluding legal/generic suffixes)
  const rawNameWords = company.name
    .replace(/[.,()'"’]/g, ' ')
    .split(/[\s/]+/)
    .map((w) => w.trim().toLowerCase())
    .filter((w) => w.length >= 3 && !COMPANY_NAME_STOPWORDS.has(w));

  for (const word of rawNameWords) {
    nameTokens.add(word);
  }

  // 1. Check company name tokens (case-insensitive word boundary)
  for (const token of nameTokens) {
    if (token.length < 3) continue;
    const re = new RegExp(`\\b${escapeRegexLiteral(token)}\\b`, 'i');
    if (re.test(textLower)) {
      return true;
    }
  }

  // 2. Check ticker/ADR symbol tokens (case-sensitive for short <= 3 char tickers like V, MO, NVO!)
  for (const sym of symbolTokens) {
    if (!sym) continue;
    if (sym.length <= 3) {
      // Short symbols must appear uppercase as standalone ticker or $TICKER / (TICKER)
      const re = new RegExp(`(?:^|[\\s(\\[$,:])(${escapeRegexLiteral(sym)})(?=$|[\\s)\\],.:;!?])`);
      if (re.test(text)) {
        return true;
      }
    } else {
      const re = new RegExp(`\\b${escapeRegexLiteral(sym)}\\b`, 'i');
      if (re.test(text)) {
        return true;
      }
    }
  }

  return false;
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

  const mapped: NewsItem[] = parsed.slice(0, 12).map((item, idx) => {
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

  // v1.5: Drop off-topic Yahoo peer-ticker articles (e.g. HIMS under NOVO-B.CO)
  return mapped
    .filter((newsItem) => isNewsItemRelevantToCompany(newsItem, company))
    .slice(0, 6);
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
    ? `news_v4_${options.ticker.toUpperCase()}`
    : `news_v4_all_${targetCompanies.map((c) => c.ticker).sort().join('_')}`;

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
