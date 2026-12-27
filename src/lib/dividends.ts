import { getEffectiveRateForDate } from './savings';
import type {
  Account,
  CompanyConfig,
  CompanyDividendsConfig,
  CompanyQuartersFile,
  DataSourceBadge,
  DividendCalendarEvent,
  DividendChangeEvent,
  DividendFrequency,
  DividendMarketHistory,
  DividendSnowballParams,
  DividendSnowballPoint,
  DividendSnowballResult,
  DividendsResponse,
  DividendsSummaryTotals,
  DividendStockSummary,
  ExposureSlice,
  FollowUpItem,
  FxRatesResult,
  MarketDividendEvent,
  MarketQuote,
  MonthlyDividendPoint,
  PortfolioHolding,
  SavingsInterestDividendBonus,
  Transaction,
  ValuationConfig,
} from './types';

function roundTo(value: number, decimals: number): number {
  const factor = Math.pow(10, decimals);
  return Math.round(value * factor) / factor;
}

const MONTH_LABELS_NB = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mai',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Okt',
  'Nov',
  'Des',
];

/**
 * Automatic country-default dividend withholding tax (%) for a Norwegian investor:
 * Norge: 0%, USA: 15%, Sverige: 15%, Canada: 15%, Danmark: 27%, fallback: 15%.
 */
export function getDefaultWithholdingTaxPct(
  country?: string | null,
  currency?: string | null,
  ticker?: string | null
): number {
  const c = (country ?? '').trim().toLowerCase();
  const cur = (currency ?? '').trim().toUpperCase();
  const t = (ticker ?? '').trim().toUpperCase();

  if (c === 'norge' || c === 'norway' || t.endsWith('.OL') || cur === 'NOK') {
    return 0;
  }
  if (
    c === 'storbritannia' ||
    c === 'united kingdom' ||
    c === 'uk' ||
    t.endsWith('.L') ||
    cur === 'GBP'
  ) {
    return 0;
  }
  if (c === 'danmark' || c === 'denmark' || t.endsWith('.CO') || cur === 'DKK') {
    return 27;
  }
  if (
    c === 'usa' ||
    c === 'united states' ||
    c === 'sverige' ||
    c === 'sweden' ||
    c === 'canada' ||
    t.endsWith('.ST') ||
    t.endsWith('.TO')
  ) {
    return 15;
  }
  return 15;
}

export function resolveWithholdingTaxPct(
  company: Pick<CompanyConfig, 'country' | 'currency' | 'ticker'>,
  config?: CompanyDividendsConfig | null
): { pct: number; source: 'override' | 'country_default' } {
  if (
    config?.withholding_tax_pct !== undefined &&
    config.withholding_tax_pct !== null &&
    Number.isFinite(config.withholding_tax_pct)
  ) {
    return { pct: config.withholding_tax_pct, source: 'override' };
  }
  return {
    pct: getDefaultWithholdingTaxPct(company.country, company.currency, company.ticker),
    source: 'country_default',
  };
}

function payoutsPerYear(frequency: DividendFrequency): number {
  switch (frequency) {
    case 'monthly':
      return 12;
    case 'quarterly':
      return 4;
    case 'semi_annual':
      return 2;
    case 'annual':
      return 1;
    case 'irregular':
      return 1;
  }
}

/**
 * Infers dividend frequency by counting ordinary payouts PER CALENDAR YEAR over the last
 * 2–4 complete calendar years and taking the MEDIAN count (#24), WITH regime-shift detection (v1.5):
 * - When the newest calendar year switches to a higher recurring frequency (e.g. HEM.ST shifting
 *   from annual 2022–2025 to semi-annual in 2026 with May + Nov payouts >= 140 days apart),
 *   the regime shift is honored instead of being masked by older historical years!
 */
export function inferFrequencyFromEvents(events: MarketDividendEvent[]): DividendFrequency {
  const regular = events.filter((e) => !e.isExtraordinary);
  if (regular.length < 2) return 'annual';

  const byYear = new Map<number, MarketDividendEvent[]>();
  let latestDateIso = '';
  for (const ev of regular) {
    const y = Number(ev.exDate.slice(0, 4));
    if (!Number.isFinite(y)) continue;
    const list = byYear.get(y) ?? [];
    list.push(ev);
    byYear.set(y, list);
    if (ev.exDate > latestDateIso) latestDateIso = ev.exDate;
  }

  const yearsDesc = Array.from(byYear.keys()).sort((a, b) => b - a);
  if (yearsDesc.length === 0) return 'annual';

  const classifyCount = (count: number): DividendFrequency => {
    if (count >= 10) return 'monthly';
    if (count >= 3) return 'quarterly';
    if (count >= 2) return 'semi_annual';
    return 'annual';
  };

  // v1.5 Regime-shift detection: newest calendar year increased payout cadence (e.g. annual -> semi_annual for HEM.ST)
  const newestYear = yearsDesc[0];
  const newestYearEvents = [...(byYear.get(newestYear) ?? [])].sort((a, b) =>
    a.exDate.localeCompare(b.exDate)
  );
  if (yearsDesc.length >= 2 && newestYearEvents.length >= 2) {
    const priorCounts = yearsDesc
      .slice(1, 5)
      .map((y) => (byYear.get(y) ?? []).length)
      .filter((c) => c > 0)
      .sort((a, b) => a - b);
    const priorMid = Math.floor(priorCounts.length / 2);
    const priorMedian =
      priorCounts.length === 0
        ? 0
        : priorCounts.length % 2 === 1
          ? priorCounts[priorMid]
          : (priorCounts[priorMid - 1] + priorCounts[priorMid]) / 2;

    if (newestYearEvents.length > priorMedian) {
      const firstEx = newestYearEvents[0].exDate;
      const lastEx = newestYearEvents[newestYearEvents.length - 1].exDate;
      const daysSpan = daysBetweenIso(firstEx, lastEx);
      const lastMonth = Number(lastEx.slice(5, 7));
      // Ensure the payouts are spaced across the year (not a single clustered double-tranche)
      let minGap = Infinity;
      for (let i = 1; i < newestYearEvents.length; i += 1) {
        const g = daysBetweenIso(newestYearEvents[i - 1].exDate, newestYearEvents[i].exDate);
        if (g < minGap) minGap = g;
      }
      if (minGap >= 25 && (daysSpan >= 140 || lastMonth >= 10 || newestYearEvents.length >= 3)) {
        return classifyCount(newestYearEvents.length);
      }
    }
  }

  let sampleYears = yearsDesc;
  if (yearsDesc.length >= 2) {
    const priorYears = yearsDesc.slice(1, 5);
    const maxPrior = Math.max(...priorYears.map((y) => (byYear.get(y) ?? []).length));
    const newestCount = newestYearEvents.length;
    const latestMonth = Number(latestDateIso.slice(5, 7));
    if (newestCount < maxPrior && latestMonth < 11) {
      sampleYears = priorYears;
    } else {
      sampleYears = yearsDesc.slice(0, 4);
    }
  }

  const counts = sampleYears
    .map((y) => (byYear.get(y) ?? []).length)
    .filter((c) => c > 0)
    .sort((a, b) => a - b);

  if (counts.length === 0) return 'annual';

  const mid = Math.floor(counts.length / 2);
  const median =
    counts.length % 2 === 1 ? counts[mid] : (counts[mid - 1] + counts[mid]) / 2;

  return classifyCount(median);
}

function addDaysIso(dateIso: string, days: number): string {
  const d = new Date(`${dateIso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function daysBetweenIso(aIso: string, bIso: string): number {
  const a = new Date(`${aIso}T00:00:00Z`).getTime();
  const b = new Date(`${bIso}T00:00:00Z`).getTime();
  if (Number.isNaN(a) || Number.isNaN(b)) return 9999;
  return Math.round((b - a) / (24 * 60 * 60 * 1000));
}

function computeSharesHeldOnDate(
  ticker: string,
  dateIso: string,
  transactions: Transaction[]
): number {
  const upper = ticker.toUpperCase();
  let shares = 0;
  for (const tx of transactions) {
    if (tx.ticker.toUpperCase() !== upper || tx.date > dateIso) continue;
    if (tx.type === 'opening_balance' || tx.type === 'buy') {
      shares += tx.shares;
    } else if (tx.type === 'sell') {
      shares = Math.max(0, shares - tx.shares);
    }
  }
  return roundTo(shares, 6);
}

function getTxGrossAndNetNok(
  tx: Transaction,
  defaultWithholdingPct: number
): { grossNok: number; netNok: number } {
  const fx = tx.fx_rate > 0 ? tx.fx_rate : 1;
  const rawNok = tx.shares * tx.price * fx;
  const whtPct =
    tx.withholding_tax_pct !== undefined && tx.withholding_tax_pct !== null
      ? tx.withholding_tax_pct
      : defaultWithholdingPct;

  // If explicit gross_amount is stored (in local currency or NOK)
  if (tx.gross_amount !== undefined && tx.gross_amount !== null && tx.gross_amount > 0) {
    const grossNok = tx.gross_amount * fx;
    const taxNok =
      tx.withholding_tax_amount !== undefined && tx.withholding_tax_amount !== null
        ? tx.withholding_tax_amount * fx
        : grossNok * (whtPct / 100);
    return {
      grossNok: roundTo(grossNok, 2),
      netNok: roundTo(Math.max(0, grossNok - taxNok), 2),
    };
  }

  // Otherwise tx.shares * tx.price * fx represents net received cash (standard in Nordnet / transactions.csv)
  const netNok = Math.max(0, rawNok - tx.fee);
  const grossNok =
    whtPct > 0 && whtPct < 100 ? netNok / (1 - whtPct / 100) : netNok;

  return {
    grossNok: roundTo(grossNok, 2),
    netNok: roundTo(netNok, 2),
  };
}

/**
 * Merges `dividends.yaml` event overrides with market-fetched dividend history,
 * deduplicating by `exDate` (override wins) and flagging extraordinary payouts.
 */
function mergeDividendEvents(
  config: CompanyDividendsConfig | null | undefined,
  marketHistory: DividendMarketHistory | null | undefined,
  currency: string
): MarketDividendEvent[] {
  const byExDate = new Map<string, MarketDividendEvent>();

  // 1. Add market events first
  for (const ev of marketHistory?.events ?? []) {
    byExDate.set(`${ev.exDate}:${ev.isExtraordinary ? 'extra' : 'ord'}`, ev);
  }

  // 2. Overlay explicit overrides from dividends.yaml (dedup matching market events within +/- 3 days!)
  for (const ov of config?.events_override ?? []) {
    const key = `${ov.ex_date}:${ov.is_extraordinary ? 'extra' : 'ord'}`;
    for (const [existingKey, existingEv] of Array.from(byExDate.entries())) {
      if (existingEv.source !== 'market') continue;
      const isExtraMatch = Boolean(existingEv.isExtraordinary) === Boolean(ov.is_extraordinary);
      if (isExtraMatch && Math.abs(daysBetweenIso(existingEv.exDate, ov.ex_date)) <= 3) {
        byExDate.delete(existingKey);
      }
    }
    byExDate.set(key, {
      exDate: ov.ex_date,
      payDate: ov.pay_date ?? addDaysIso(ov.ex_date, 14),
      amount: ov.amount_per_share,
      currency: (ov.currency ?? currency).toUpperCase(),
      isExtraordinary: Boolean(ov.is_extraordinary),
      note: ov.note,
      source: 'override',
    });
  }

  const all = Array.from(byExDate.values()).sort((a, b) => a.exDate.localeCompare(b.exDate));

  // Heuristic extraordinary detection ONLY for unlabeled market events:
  // if a market event is > 2.2x median of preceding 4 regular events AND another event occurred within 21 days
  const regularAmounts: number[] = [];
  for (let i = 0; i < all.length; i += 1) {
    const ev = all[i];
    if (ev.source === 'market' && !ev.isExtraordinary && regularAmounts.length >= 3) {
      const recent = regularAmounts.slice(-4).sort((a, b) => a - b);
      const median = recent[Math.floor(recent.length / 2)];
      const nearPrev = i > 0 && Math.abs(daysBetweenIso(all[i - 1].exDate, ev.exDate)) <= 21;
      if (median > 0 && ev.amount > median * 2.2 && nearPrev) {
        ev.isExtraordinary = true;
        continue;
      }
    }
    if (!ev.isExtraordinary) {
      regularAmounts.push(ev.amount);
    }
  }

  return all;
}

function computeAnnualOrdinaryCagr(
  regularEvents: MarketDividendEvent[],
  yearsBack: number,
  referenceYear: number
): number | null {
  if (regularEvents.length < 2) return null;

  const byYear = new Map<number, number>();
  for (const ev of regularEvents) {
    const y = Number(ev.exDate.slice(0, 4));
    if (!Number.isFinite(y) || y > referenceYear) continue;
    byYear.set(y, (byYear.get(y) ?? 0) + ev.amount);
  }

  const years = Array.from(byYear.keys()).sort((a, b) => a - b);
  if (years.length < 2) return null;

  // Use latest year with data <= referenceYear (or referenceYear - 1 if current year partial)
  const latestYear = years[years.length - 1];
  const targetBaseYear = latestYear - yearsBack;

  // Exact match or closest available year within +/- 1 year if sufficient span
  const startYear = byYear.has(targetBaseYear)
    ? targetBaseYear
    : years.find((y) => y >= targetBaseYear - 1 && y <= targetBaseYear + 1 && latestYear - y >= yearsBack - 1);

  if (startYear === undefined || startYear >= latestYear) return null;

  const startVal = byYear.get(startYear) ?? 0;
  const endVal = byYear.get(latestYear) ?? 0;
  const span = latestYear - startYear;
  if (startVal <= 0 || endVal <= 0 || span <= 0) return null;

  const cagr = (Math.pow(endVal / startVal, 1 / span) - 1) * 100;
  return roundTo(cagr, 2);
}

function detectDividendChangesForCompany(params: {
  company: CompanyConfig;
  events: MarketDividendEvent[];
  frequency?: DividendFrequency;
  referenceDateIso: string;
}): DividendChangeEvent[] {
  const { company, events, frequency, referenceDateIso } = params;
  const changes: DividendChangeEvent[] = [];
  const cutoffIso = addDaysIso(referenceDateIso, -400);

  // 1. Flag recent extraordinary payouts
  for (const ev of events) {
    if (ev.isExtraordinary && ev.exDate >= cutoffIso) {
      changes.push({
        id: `div-extra-${company.ticker}-${ev.exDate}`,
        ticker: company.ticker,
        companyName: company.name,
        date: ev.exDate,
        changeType: 'extraordinary',
        previousDps: null,
        newDps: roundTo(ev.amount, 4),
        changePct: null,
        currency: ev.currency,
        summary: `Ekstraordinært utbytte på ${ev.amount.toFixed(2)} ${ev.currency}/aksje${
          ev.note ? ` (${ev.note})` : ''
        }.`,
      });
    }
  }

  // 2. Compare latest regular payout against the matching prior payout.
  //    For semi-annual / annual / irregular payers (e.g. Bouvet / Novo Nordisk with smaller interim
  //    and larger final installments), compare YoY (~280-450 days earlier) instead of the previous
  //    installment to avoid false-positive "dividend cut" alerts!
  const regular = events
    .filter((e) => !e.isExtraordinary)
    .sort((a, b) => a.exDate.localeCompare(b.exDate));

  if (regular.length >= 2) {
    const latest = regular[regular.length - 1];
    const resolvedFreq = frequency ?? inferFrequencyFromEvents(regular);
    const isSeasonalPayer =
      resolvedFreq === 'semi_annual' || resolvedFreq === 'annual' || resolvedFreq === 'irregular';

    let previous: MarketDividendEvent | undefined;
    if (isSeasonalPayer) {
      previous = [...regular]
        .slice(0, -1)
        .reverse()
        .find((e) => {
          const gap = daysBetweenIso(e.exDate, latest.exDate);
          return gap >= 280 && gap <= 450;
        });
    } else {
      previous = regular[regular.length - 2];
    }

    if (previous && latest.exDate >= cutoffIso && previous.amount > 0) {
      const pct = ((latest.amount - previous.amount) / previous.amount) * 100;
      const confirmedDirection = Math.abs(pct) >= 1.5;

      if (confirmedDirection) {
        const isIncrease = pct > 0;
        const seasonSuffix =
          resolvedFreq === 'semi_annual' ? ' mot tilsvarende halvår i fjor' : '';
        changes.push({
          id: `div-chg-${company.ticker}-${latest.exDate}`,
          ticker: company.ticker,
          companyName: company.name,
          date: latest.exDate,
          changeType: isIncrease ? 'increase' : 'cut',
          previousDps: roundTo(previous.amount, 4),
          newDps: roundTo(latest.amount, 4),
          changePct: roundTo(pct, 1),
          currency: latest.currency,
          summary: isIncrease
            ? `Utbytte økt med +${pct.toFixed(1)} %${seasonSuffix} (fra ${previous.amount.toFixed(2)} til ${latest.amount.toFixed(2)} ${latest.currency}).`
            : `Utbytte redusert med ${pct.toFixed(1)} %${seasonSuffix} (fra ${previous.amount.toFixed(2)} til ${latest.amount.toFixed(2)} ${latest.currency}).`,
        });
      }
    }
  }

  return changes;
}

/**
 * Computes a 5–10 year Dividend Snowball projection showing annual net/gross dividend income
 * WITHOUT DRIP vs. WITH DRIP (reinvesting net dividends at `portfolioYieldPct`).
 */
export function computeDividendSnowball(params: DividendSnowballParams): DividendSnowballResult {
  const years = Math.max(1, Math.min(20, Math.round(params.years || 10)));
  const startYear = params.startYear ?? new Date().getUTCFullYear();
  const g = params.annualGrowthPct / 100;
  const y = Math.max(0, params.portfolioYieldPct / 100);
  const netToGrossRatio =
    params.baseAnnualNetNok > 0 && params.baseAnnualGrossNok > 0
      ? params.baseAnnualGrossNok / params.baseAnnualNetNok
      : 1;

  const points: DividendSnowballPoint[] = [];
  let netNoDrip = Math.max(0, params.baseAnnualNetNok);
  let netWithDrip = Math.max(0, params.baseAnnualNetNok);
  let cumNoDrip = 0;
  let cumWithDrip = 0;

  for (let yr = 0; yr <= years; yr += 1) {
    if (yr > 0) {
      // Organic dividend growth on existing shares
      netNoDrip = netNoDrip * (1 + g);
      // With DRIP: previous year's net dividend buys additional yield-generating shares
      const dripExtraIncome = netWithDrip * y;
      netWithDrip = (netWithDrip + dripExtraIncome) * (1 + g);
    }

    if (yr > 0) {
      cumNoDrip += netNoDrip;
      cumWithDrip += netWithDrip;
    }

    points.push({
      year: yr,
      calendarYear: startYear + yr,
      annualNetWithoutDripNok: roundTo(netNoDrip, 2),
      annualGrossWithoutDripNok: roundTo(netNoDrip * netToGrossRatio, 2),
      annualNetWithDripNok: roundTo(netWithDrip, 2),
      annualGrossWithDripNok: roundTo(netWithDrip * netToGrossRatio, 2),
      cumulativeNetWithoutDripNok: roundTo(cumNoDrip, 2),
      cumulativeNetWithDripNok: roundTo(cumWithDrip, 2),
    });
  }

  const last = points[points.length - 1];
  const finalNet = params.dripEnabled
    ? last.annualNetWithDripNok
    : last.annualNetWithoutDripNok;
  const finalGross = params.dripEnabled
    ? last.annualGrossWithDripNok
    : last.annualGrossWithoutDripNok;

  return {
    params: { ...params, years, startYear },
    points,
    finalYearNetNok: finalNet,
    finalYearGrossNok: finalGross,
    dripBonusFinalYearNetNok: roundTo(
      last.annualNetWithDripNok - last.annualNetWithoutDripNok,
      2
    ),
    totalCumulativeNetNok: params.dripEnabled
      ? last.cumulativeNetWithDripNok
      : last.cumulativeNetWithoutDripNok,
  };
}

export interface ComputeDividendsInput {
  dataSource: DataSourceBadge;
  companies: CompanyConfig[];
  holdings: PortfolioHolding[];
  transactions: Transaction[];
  accounts?: Account[];
  valuations: Record<string, ValuationConfig | null>;
  quarters: Record<string, CompanyQuartersFile | null>;
  dividendsConfigs: Record<string, CompanyDividendsConfig | null>;
  marketHistories: Record<string, DividendMarketHistory | null>;
  quotes: Record<string, MarketQuote>;
  fxRates: FxRatesResult;
  referenceDate?: Date;
  snowballOptions?: Partial<DividendSnowballParams>;
}

function formatShortCompanyName(name: string): string {
  const cleaned = name
    .replace(/,?\s+\b(Inc\.?|Incorporated|Corporation|Corp\.?|ASA|AS|AB|A\/S|N\.V\.|NV|PLC|SE|S\.A\.|AG|Limited|Ltd\.?|Holding|Group)\b\.?/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || name.trim();
}

export function computeDividendsPortfolio(input: ComputeDividendsInput): DividendsResponse {
  const refDate = input.referenceDate ?? new Date();
  const todayIso = refDate.toISOString().slice(0, 10);
  const currentYear = Number(todayIso.slice(0, 4));
  const ytdStartIso = `${currentYear}-01-01`;
  const ltmStartIso = addDaysIso(todayIso, -365);

  const holdingsByTicker = new Map(
    input.holdings.map((h) => [h.ticker.toUpperCase(), h])
  );

  const stocks: DividendStockSummary[] = [];
  const calendar: DividendCalendarEvent[] = [];
  const recentChanges: DividendChangeEvent[] = [];

  // Initialize 12-month calendar year series (Jan..Dec of current year)
  const monthlyMap = new Map<string, MonthlyDividendPoint>();
  for (let m = 0; m < 12; m += 1) {
    const mm = String(m + 1).padStart(2, '0');
    const key = `${currentYear}-${mm}`;
    monthlyMap.set(key, {
      month: key,
      label: MONTH_LABELS_NB[m],
      receivedNetNok: 0,
      receivedGrossNok: 0,
      expectedNetNok: 0,
      expectedGrossNok: 0,
    });
  }

  // #22: Initialize rolling next 12 months series starting from current month (e.g. 2026-12 .. 2027-11)
  const currentMonthIdx = Number(todayIso.slice(5, 7)) - 1;
  const rollingMap = new Map<string, MonthlyDividendPoint>();
  const rollingMonthKeys: string[] = [];
  const rollingKeyByCalendarMonth = new Map<number, string>();
  for (let offset = 0; offset < 12; offset += 1) {
    const totalMonth = currentMonthIdx + offset;
    const year = currentYear + Math.floor(totalMonth / 12);
    const monthIdx = totalMonth % 12;
    const mm = String(monthIdx + 1).padStart(2, '0');
    const key = `${year}-${mm}`;
    rollingMonthKeys.push(key);
    rollingKeyByCalendarMonth.set(monthIdx, key);
    rollingMap.set(key, {
      month: key,
      label: `${MONTH_LABELS_NB[monthIdx]} '${String(year).slice(2)}`,
      receivedNetNok: 0,
      receivedGrossNok: 0,
      expectedNetNok: 0,
      expectedGrossNok: 0,
    });
  }
  const currentMonthKey = rollingMonthKeys[0];

  let totalProjectedNetNok = 0;
  let totalProjectedGrossNok = 0;
  let totalReceivedYtdNetNok = 0;
  let totalReceivedYtdGrossNok = 0;
  let totalReceivedLtmNetNok = 0;
  let totalReceivedLtmGrossNok = 0;
  let totalReceivedAllTimeNetNok = 0;
  let totalReceivedAllTimeGrossNok = 0;
  let totalEquityValueNok = 0;
  let totalCostBasisNok = 0;

  let weightedGrowthNum = 0;
  let weightedGrowthDen = 0;

  const byCompanyBuckets = new Map<string, { label: string; fullLabel: string; valueNok: number }>();
  const bySectorBuckets = new Map<string, number>();

  for (const company of input.companies) {
    const ticker = company.ticker.toUpperCase();
    const holding = holdingsByTicker.get(ticker) ?? null;
    const shares = holding?.shares ?? 0;
    const fx =
      company.currency.toUpperCase() === 'NOK'
        ? 1
        : input.fxRates.rates[company.currency.toUpperCase()] ?? 1;

    if (holding) {
      totalEquityValueNok += holding.marketValueNok;
      totalCostBasisNok += holding.costBasisNok;
    }

    const divConfig = input.dividendsConfigs[company.ticker] ?? null;
    const marketHist = input.marketHistories[company.ticker] ?? null;
    const quote = input.quotes[company.ticker];
    const valuation = input.valuations[company.ticker];
    const quartersFile = input.quarters[company.ticker];

    const { pct: withholdingTaxPct, source: withholdingTaxSource } = resolveWithholdingTaxPct(
      company,
      divConfig
    );

    const events = mergeDividendEvents(divConfig, marketHist, company.currency);
    const regularEvents = events.filter((e) => !e.isExtraordinary);
    const extraEvents = events.filter((e) => e.isExtraordinary);

    // Only honor divConfig.frequency as an override when explicitly set to manual,
    // non-default (not the legacy hardcoded 'quarterly'), or when market history is too sparse (< 2 events).
    const useConfigFrequency =
      Boolean(divConfig?.frequency) &&
      (divConfig?.frequency_source === 'manual' ||
        divConfig?.frequency !== 'quarterly' ||
        regularEvents.length < 2);
    const frequency: DividendFrequency = useConfigFrequency
      ? divConfig!.frequency!
      : inferFrequencyFromEvents(events);
    const cadence = payoutsPerYear(frequency);

    // Annual ORDINARY DPS (strictly excludes extraordinary one-off payouts!)
    // Hard 12-month window (<= 385 days from latest regular payout) prevents ever summing 2–4 years together.
    const pastOrCurrentRegular = regularEvents.filter(
      (e) => e.exDate <= addDaysIso(todayIso, 365)
    );
    const activeRegularPool =
      pastOrCurrentRegular.length > 0 ? pastOrCurrentRegular : regularEvents;
    const latestRegular =
      activeRegularPool.length > 0 ? activeRegularPool[activeRegularPool.length - 1] : null;
    const hasFutureDeclaredEx = Boolean(
      (divConfig?.next_ex_date_override && divConfig.next_ex_date_override >= todayIso) ||
        (marketHist?.nextExDate && marketHist.nextExDate >= todayIso) ||
        events.some((e) => !e.isExtraordinary && e.exDate >= todayIso)
    );
    const daysSinceLastRegular = latestRegular ? daysBetweenIso(latestRegular.exDate, todayIso) : null;
    const isDividendSuspended =
      divConfig?.annual_ordinary_dps_override === null ||
      divConfig?.annual_ordinary_dps_override === undefined
        ? Boolean(
            latestRegular &&
              !hasFutureDeclaredEx &&
              daysSinceLastRegular !== null &&
              (daysSinceLastRegular > 430 ||
                (daysSinceLastRegular > 365 &&
                  marketHist?.trailingAnnualDps === 0 &&
                  !(marketHist?.forwardAnnualDps && marketHist.forwardAnnualDps > 0)))
          )
        : false;

    const lastCycleEvents = latestRegular
      ? activeRegularPool
          .slice(-cadence)
          .filter((e) => daysBetweenIso(e.exDate, latestRegular.exDate) <= 385)
      : [];

    let annualOrdinaryDps = 0;
    if (
      divConfig?.annual_ordinary_dps_override !== undefined &&
      divConfig.annual_ordinary_dps_override !== null
    ) {
      annualOrdinaryDps = divConfig.annual_ordinary_dps_override;
    } else if (isDividendSuspended) {
      annualOrdinaryDps = 0;
    } else if (lastCycleEvents.length === cadence) {
      annualOrdinaryDps = lastCycleEvents.reduce((sum, e) => sum + e.amount, 0);
    } else if (marketHist?.forwardAnnualDps && marketHist.forwardAnnualDps > 0) {
      annualOrdinaryDps = marketHist.forwardAnnualDps;
    } else if (marketHist?.trailingAnnualDps && marketHist.trailingAnnualDps > 0) {
      annualOrdinaryDps = marketHist.trailingAnnualDps;
    } else if (lastCycleEvents.length > 0) {
      annualOrdinaryDps =
        divConfig?.frequency_source === 'manual' && latestRegular
          ? latestRegular.amount * cadence
          : lastCycleEvents.reduce((sum, e) => sum + e.amount, 0);
    }

    // Trailing 12m extraordinary DPS (tracked separately, NOT added to projected ordinary income)
    const annualExtraordinaryDps = extraEvents
      .filter((e) => e.exDate >= ltmStartIso && e.exDate <= todayIso)
      .reduce((sum, e) => sum + e.amount, 0);

    const currentPrice =
      holding?.currentPrice ?? quote?.price ?? valuation?.current_price_override ?? null;
    const gavLocal = holding?.gavLocal ?? 0;

    const netFactor = Math.max(0, 1 - withholdingTaxPct / 100);

    const currentYieldGrossPct =
      currentPrice && currentPrice > 0 && annualOrdinaryDps > 0
        ? roundTo((annualOrdinaryDps / currentPrice) * 100, 2)
        : null;
    const currentYieldNetPct =
      currentYieldGrossPct !== null ? roundTo(currentYieldGrossPct * netFactor, 2) : null;

    // NOK Yield on Cost: compare live NOK dividend (`annualOrdinaryDps * fx`) against `holding.gavNok`
    const yieldOnCostGrossPct =
      holding && holding.gavNok > 0 && annualOrdinaryDps > 0
        ? roundTo(((annualOrdinaryDps * fx) / holding.gavNok) * 100, 2)
        : gavLocal > 0 && annualOrdinaryDps > 0
          ? roundTo((annualOrdinaryDps / gavLocal) * 100, 2)
          : null;
    const yieldOnCostNetPct =
      yieldOnCostGrossPct !== null ? roundTo(yieldOnCostGrossPct * netFactor, 2) : null;

    const dividendCagr3yPct = computeAnnualOrdinaryCagr(regularEvents, 3, currentYear);
    const dividendCagr5yPct = computeAnnualOrdinaryCagr(regularEvents, 5, currentYear);

    // Payout ratios from valuation baseline or trailing 4 quarters
    const epsBaseline =
      valuation?.baseline.eps ??
      (quartersFile && quartersFile.quarters.length >= 4
        ? quartersFile.quarters
            .slice(-4)
            .reduce((acc, q) => acc + (q.eps ?? 0), 0)
        : null);
    const fcfPerShareBaseline = valuation?.baseline.fcf_per_share ?? null;

    const payoutRatioEpsPct =
      epsBaseline && epsBaseline > 0 && annualOrdinaryDps > 0
        ? roundTo((annualOrdinaryDps / epsBaseline) * 100, 1)
        : null;
    const payoutRatioFcfPct =
      fcfPerShareBaseline && fcfPerShareBaseline > 0 && annualOrdinaryDps > 0
        ? roundTo((annualOrdinaryDps / fcfPerShareBaseline) * 100, 1)
        : null;

    // Projected annual dividend (strictly ordinary!) for currently held shares
    const projectedAnnualGrossNok = roundTo(shares * annualOrdinaryDps * fx, 2);
    const projectedAnnualNetNok = roundTo(projectedAnnualGrossNok * netFactor, 2);

    if (shares > 0 && projectedAnnualNetNok > 0) {
      totalProjectedGrossNok += projectedAnnualGrossNok;
      totalProjectedNetNok += projectedAnnualNetNok;
      const shortName = formatShortCompanyName(company.name);
      const shortLabel = `${company.ticker} · ${shortName}`;
      const fullLabel = `${company.ticker} · ${company.name}`;
      const prevBucket = byCompanyBuckets.get(company.ticker);
      byCompanyBuckets.set(company.ticker, {
        label: shortLabel,
        fullLabel,
        valueNok: (prevBucket?.valueNok ?? 0) + projectedAnnualNetNok,
      });
      bySectorBuckets.set(
        company.sector || 'Annet',
        (bySectorBuckets.get(company.sector || 'Annet') ?? 0) + projectedAnnualNetNok
      );

      const bestGrowth = dividendCagr3yPct ?? dividendCagr5yPct;
      if (bestGrowth !== null) {
        weightedGrowthNum += projectedAnnualNetNok * bestGrowth;
        weightedGrowthDen += projectedAnnualNetNok;
      }
    }

    // Actual received dividends from transactions.csv
    const divTxs = input.transactions.filter(
      (tx) => tx.type === 'dividend' && tx.ticker.toUpperCase() === ticker
    );
    let receivedYtdGross = 0;
    let receivedYtdNet = 0;
    let receivedLtmGross = 0;
    let receivedLtmNet = 0;
    let receivedAllGross = 0;
    let receivedAllNet = 0;
    let currentMonthReceivedOrdinaryGross = 0;
    let currentMonthReceivedOrdinaryNet = 0;

    for (const tx of divTxs) {
      const { grossNok, netNok } = getTxGrossAndNetNok(tx, withholdingTaxPct);
      receivedAllGross += grossNok;
      receivedAllNet += netNok;
      if (tx.date >= ltmStartIso && tx.date <= todayIso) {
        receivedLtmGross += grossNok;
        receivedLtmNet += netNok;
      }
      if (tx.date >= ytdStartIso && tx.date <= todayIso) {
        receivedYtdGross += grossNok;
        receivedYtdNet += netNok;
        const monthKey = tx.date.slice(0, 7);
        const bucket = monthlyMap.get(monthKey);
        if (bucket) {
          bucket.receivedNetNok = roundTo(bucket.receivedNetNok + netNok, 2);
          bucket.receivedGrossNok = roundTo(bucket.receivedGrossNok + grossNok, 2);
        }
      }
      if (tx.date.slice(0, 7) === currentMonthKey && tx.date <= todayIso && !tx.is_extraordinary) {
        currentMonthReceivedOrdinaryGross += grossNok;
        currentMonthReceivedOrdinaryNet += netNok;
      }
    }

    totalReceivedYtdGrossNok += receivedYtdGross;
    totalReceivedYtdNetNok += receivedYtdNet;
    totalReceivedLtmGrossNok += receivedLtmGross;
    totalReceivedLtmNetNok += receivedLtmNet;
    totalReceivedAllTimeGrossNok += receivedAllGross;
    totalReceivedAllTimeNetNok += receivedAllNet;

    // #27: Hard Watchlist/Portfolio invariant — owned shares > 0 ALWAYS report status: 'portfolio'
    const effectiveCompanyStatus =
      holding !== null && holding.shares > 0 ? ('portfolio' as const) : company.status;

    // Build calendar events: cover ALL of current year (YTD) + last 90 days through next 365 days
    // so auto-recorded YTD payouts (#16) are never missed when older than 90 days!
    const rolling90Iso = addDaysIso(todayIso, -90);
    const calStartIso = ytdStartIso < rolling90Iso ? ytdStartIso : rolling90Iso;
    const calEndIso = addDaysIso(todayIso, 365);

    const calendarCandidates: MarketDividendEvent[] = events.filter((e) => {
      const evPay = e.payDate ?? addDaysIso(e.exDate, 14);
      return (e.exDate >= calStartIso || evPay >= calStartIso) && e.exDate <= calEndIso;
    });

    // Also auto-record any older LTM/historical past payouts strictly before calStartIso
    // so receivedLtm & receivedAllTime never miss dividends outside the calendar window
    for (const ev of events) {
      const evPay = ev.payDate ?? addDaysIso(ev.exDate, 14);
      if (ev.exDate >= calStartIso || evPay >= calStartIso || evPay > todayIso) {
        continue;
      }
      const sharesOnEx = computeSharesHeldOnDate(ticker, ev.exDate, input.transactions);
      if (sharesOnEx <= 0) continue;
      const recordedInLedger = divTxs.some(
        (tx) =>
          Math.abs(daysBetweenIso(tx.date, evPay)) <= 14 ||
          Math.abs(daysBetweenIso(tx.date, ev.exDate)) <= 14
      );
      if (recordedInLedger) continue;
      const estimatedGrossNok = roundTo(sharesOnEx * ev.amount * fx, 2);
      const estimatedNetNok = roundTo(estimatedGrossNok * netFactor, 2);
      receivedAllGross += estimatedGrossNok;
      receivedAllNet += estimatedNetNok;
      totalReceivedAllTimeGrossNok += estimatedGrossNok;
      totalReceivedAllTimeNetNok += estimatedNetNok;
      if (evPay >= ltmStartIso && evPay <= todayIso) {
        receivedLtmGross += estimatedGrossNok;
        receivedLtmNet += estimatedNetNok;
        totalReceivedLtmGrossNok += estimatedGrossNok;
        totalReceivedLtmNetNok += estimatedNetNok;
      }
    }

    // Helper: estimate DPS for an upcoming ex-date:
    // - For uneven semi-annual/annual payers (BOUV.OL 3.00/0.70, NOVO-B.CO 7.95/3.75): match exact seasonal month!
    // - For quarterly/monthly steady payers (MO, MSFT, BTI, MCD, V): use latest regular payout rate (post-hike)!
    const isSeasonalUneven =
      frequency === 'semi_annual' || frequency === 'annual' || frequency === 'irregular';

    const estimateSeasonalDpsForDate = (targetExIso: string): number | null => {
      if (divConfig?.next_dps_override !== undefined && divConfig.next_dps_override !== null) {
        return divConfig.next_dps_override;
      }
      if (!isSeasonalUneven && latestRegular) {
        return roundTo(latestRegular.amount, 4);
      }
      if (lastCycleEvents.length === cadence && divConfig?.annual_ordinary_dps_override == null) {
        const targetMonth = Number(targetExIso.slice(5, 7));
        const sameMonth = lastCycleEvents.find(
          (e) => Number(e.exDate.slice(5, 7)) === targetMonth
        );
        if (sameMonth) return roundTo(sameMonth.amount, 4);
        let closest = lastCycleEvents[0];
        let bestDist = 12;
        for (const e of lastCycleEvents) {
          const m = Number(e.exDate.slice(5, 7));
          const dist = Math.min(Math.abs(m - targetMonth), 12 - Math.abs(m - targetMonth));
          if (dist < bestDist) {
            bestDist = dist;
            closest = e;
          }
        }
        return roundTo(closest.amount, 4);
      }
      if (latestRegular) return roundTo(latestRegular.amount, 4);
      return annualOrdinaryDps > 0 ? roundTo(annualOrdinaryDps / cadence, 4) : null;
    };

    // Inject future declared ex-date (from explicit override OR live marketHist.nextExDate >= todayIso ONLY!)
    const validOverrideNextEx =
      divConfig?.next_ex_date_override && divConfig.next_ex_date_override >= todayIso
        ? divConfig.next_ex_date_override
        : null;
    const validMarketNextEx =
      !isDividendSuspended &&
      annualOrdinaryDps > 0 &&
      marketHist?.nextExDate &&
      marketHist.nextExDate >= todayIso
        ? marketHist.nextExDate
        : null;
    const injectedDeclaredEx = validOverrideNextEx ?? validMarketNextEx;

    if (
      injectedDeclaredEx &&
      injectedDeclaredEx <= calEndIso &&
      !calendarCandidates.some((c) => Math.abs(daysBetweenIso(c.exDate, injectedDeclaredEx)) <= 3)
    ) {
      const injectedDps = estimateSeasonalDpsForDate(injectedDeclaredEx);
      if (injectedDps && injectedDps > 0) {
        const injectedPay =
          validOverrideNextEx && divConfig?.next_pay_date_override
            ? divConfig.next_pay_date_override
            : marketHist?.nextPayDate && marketHist.nextPayDate >= injectedDeclaredEx
              ? marketHist.nextPayDate
              : addDaysIso(injectedDeclaredEx, 14);
        calendarCandidates.push({
          exDate: injectedDeclaredEx,
          payDate: injectedPay,
          amount: injectedDps,
          currency: company.currency,
          isExtraordinary: false,
          source: validOverrideNextEx ? 'override' : 'market',
        });
      }
    }

    // Generate future seasonal projections for all dividend payers with annualOrdinaryDps > 0
    // (used both for calendar projections when shares > 0 AND for honest future nextExDate!)
    const projectedFutureEvents: MarketDividendEvent[] = [];
    if (annualOrdinaryDps > 0 && !isDividendSuspended) {
      if (lastCycleEvents.length === cadence && divConfig?.annual_ordinary_dps_override == null) {
        for (const baseEv of lastCycleEvents) {
          const d = new Date(`${baseEv.exDate}T00:00:00Z`);
          while (d.toISOString().slice(0, 10) < todayIso) {
            d.setUTCFullYear(d.getUTCFullYear() + 1);
          }
          const candidate = d.toISOString().slice(0, 10);
          if (candidate >= todayIso && candidate <= calEndIso) {
            projectedFutureEvents.push({
              exDate: candidate,
              payDate: addDaysIso(candidate, 14),
              amount: roundTo(
                !isSeasonalUneven && latestRegular ? latestRegular.amount : baseEv.amount,
                4
              ),
              currency: company.currency,
              isExtraordinary: false,
              note: 'Estimert fra utbyttefrekvens',
              source: 'market',
            });
          }
        }
      } else {
        const stepMonths = Math.max(1, Math.round(12 / cadence));
        const anchorEx = regularEvents[regularEvents.length - 1]?.exDate ?? `${currentYear}-03-15`;
        let candidate = anchorEx;
        for (let step = 0; step < cadence + 12; step += 1) {
          const d = new Date(`${candidate}T00:00:00Z`);
          d.setUTCMonth(d.getUTCMonth() + stepMonths);
          candidate = d.toISOString().slice(0, 10);
          if (candidate > calEndIso) break;
          if (candidate >= todayIso) {
            projectedFutureEvents.push({
              exDate: candidate,
              payDate: addDaysIso(candidate, 14),
              amount: roundTo(annualOrdinaryDps / cadence, 4),
              currency: company.currency,
              isExtraordinary: false,
              note: 'Estimert fra utbyttefrekvens',
              source: 'market',
            });
          }
        }
      }
      projectedFutureEvents.sort((a, b) => a.exDate.localeCompare(b.exDate));
    }

    // Add non-overlapping future seasonal projections to calendarCandidates for held stocks
    if (shares > 0 && projectedFutureEvents.length > 0) {
      for (const proj of projectedFutureEvents) {
        const alreadyCovered = calendarCandidates.some(
          (c) => Math.abs(daysBetweenIso(c.exDate, proj.exDate)) <= 21
        );
        if (!alreadyCovered) {
          calendarCandidates.push(proj);
        }
      }
    }

    // Track future declared events for this company to compute honest future-only nextExDate/nextDps!
    const futureDeclaredForCompany: Array<{
      exDate: string;
      payDate: string;
      amount: number;
      isExtraordinary: boolean;
    }> = [];

    for (const ev of calendarCandidates) {
      const payDate = ev.payDate ?? addDaysIso(ev.exDate, 14);
      const sharesOnEx =
        ev.exDate <= todayIso
          ? computeSharesHeldOnDate(ticker, ev.exDate, input.transactions)
          : shares;

      // Check if already recorded in transactions.csv (within +/- 14 days of payDate or exDate)
      const recordedInLedger = divTxs.some(
        (tx) =>
          Math.abs(daysBetweenIso(tx.date, payDate)) <= 14 ||
          Math.abs(daysBetweenIso(tx.date, ev.exDate)) <= 14
      );
      const isPaidDate = payDate <= todayIso;
      // #16: Automatically record past/due dividends on pay_date <= today without manual confirmation!
      const autoRecorded = !recordedInLedger && isPaidDate && sharesOnEx > 0;
      const confirmed = recordedInLedger || autoRecorded;
      const status: DividendCalendarEvent['status'] = confirmed ? 'received' : 'upcoming';

      // #24: Distinguish declared/actual dividend dates from projected/estimated future dates
      const isDeclared =
        status === 'received' ||
        ev.source === 'override' ||
        (ev.exDate >= todayIso &&
          Boolean(marketHist?.nextExDate) &&
          marketHist?.nextExDate === ev.exDate &&
          ev.note !== 'Estimert fra utbyttefrekvens');

      if (isDeclared && ev.exDate >= todayIso && ev.amount > 0) {
        futureDeclaredForCompany.push({
          exDate: ev.exDate,
          payDate,
          amount: roundTo(ev.amount, 4),
          isExtraordinary: Boolean(ev.isExtraordinary),
        });
      }

      // #24: Skip historical/past events where the user held 0 shares (not owned on ex-date and not in ledger)!
      if (ev.exDate < todayIso && isPaidDate && sharesOnEx <= 0 && !recordedInLedger) {
        continue;
      }
      if (sharesOnEx <= 0 && effectiveCompanyStatus !== 'portfolio') {
        continue;
      }

      // Projections (isDeclared === false) must ONLY be future events with held shares > 0 & amount > 0!
      if (!isDeclared && ((ev.exDate < todayIso && payDate < todayIso) || sharesOnEx <= 0 || ev.amount <= 0)) {
        continue;
      }

      const estimatedGrossNok = roundTo(sharesOnEx * ev.amount * fx, 2);
      const estimatedNetNok = roundTo(estimatedGrossNok * netFactor, 2);

      if (autoRecorded) {
        receivedAllGross += estimatedGrossNok;
        receivedAllNet += estimatedNetNok;
        totalReceivedAllTimeGrossNok += estimatedGrossNok;
        totalReceivedAllTimeNetNok += estimatedNetNok;
        if (payDate >= ltmStartIso && payDate <= todayIso) {
          receivedLtmGross += estimatedGrossNok;
          receivedLtmNet += estimatedNetNok;
          totalReceivedLtmGrossNok += estimatedGrossNok;
          totalReceivedLtmNetNok += estimatedNetNok;
        }
        if (payDate >= ytdStartIso && payDate <= todayIso) {
          receivedYtdGross += estimatedGrossNok;
          receivedYtdNet += estimatedNetNok;
          totalReceivedYtdGrossNok += estimatedGrossNok;
          totalReceivedYtdNetNok += estimatedNetNok;
          const monthKey = payDate.slice(0, 7);
          const bucket = monthlyMap.get(monthKey);
          if (bucket) {
            bucket.receivedNetNok = roundTo(bucket.receivedNetNok + estimatedNetNok, 2);
            bucket.receivedGrossNok = roundTo(bucket.receivedGrossNok + estimatedGrossNok, 2);
          }
        }
        if (payDate.slice(0, 7) === currentMonthKey && !ev.isExtraordinary) {
          currentMonthReceivedOrdinaryGross += estimatedGrossNok;
          currentMonthReceivedOrdinaryNet += estimatedNetNok;
        }
      }

      calendar.push({
        id: `divcal-${ticker}-${ev.exDate}-${ev.isExtraordinary ? 'extra' : 'ord'}`,
        ticker: company.ticker,
        companyName: company.name,
        exDate: ev.exDate,
        payDate,
        amountPerShare: roundTo(ev.amount, 4),
        currency: ev.currency,
        fxRateToNok: roundTo(fx, 4),
        sharesOnExDate: sharesOnEx,
        isExtraordinary: Boolean(ev.isExtraordinary),
        withholdingTaxPct,
        estimatedGrossNok,
        estimatedNetNok,
        confirmed,
        canConfirm: false,
        autoRecorded,
        isDeclared,
        status,
        note: ev.note,
      });

      // Add strictly UPCOMING current-year payouts to expected monthly chart bar
      if (!confirmed && sharesOnEx > 0 && payDate.startsWith(`${currentYear}-`)) {
        const monthKey = payDate.slice(0, 7);
        const bucket = monthlyMap.get(monthKey);
        if (bucket) {
          bucket.expectedNetNok = roundTo(bucket.expectedNetNok + estimatedNetNok, 2);
          bucket.expectedGrossNok = roundTo(bucket.expectedGrossNok + estimatedGrossNok, 2);
        }
      }
    }

    // v1.5: Honest future-only nextExDate / nextPayDate / nextDps / nextIsEstimated!
    // NEVER shows a past date (< todayIso) or suspended/non-payer date like 2005-03-24 or 2025-05-12.
    let nextExDate: string | null = null;
    let nextPayDate: string | null = null;
    let nextDps: number | null = null;
    let nextIsExtraordinary = false;
    let nextIsEstimated = false;

    if (annualOrdinaryDps > 0 && !isDividendSuspended) {
      futureDeclaredForCompany.sort((a, b) => a.exDate.localeCompare(b.exDate));
      const earliestDeclared = futureDeclaredForCompany[0];
      if (earliestDeclared) {
        nextExDate = earliestDeclared.exDate;
        nextPayDate = earliestDeclared.payDate;
        nextDps = earliestDeclared.amount;
        nextIsExtraordinary = earliestDeclared.isExtraordinary;
        nextIsEstimated = false;
      } else if (projectedFutureEvents.length > 0) {
        const earliestProj = projectedFutureEvents[0];
        nextExDate = earliestProj.exDate;
        nextPayDate = earliestProj.payDate ?? addDaysIso(earliestProj.exDate, 14);
        nextDps = roundTo(earliestProj.amount, 4);
        nextIsExtraordinary = false;
        nextIsEstimated = true;
      }
    }

    // #22 & #24: Populate rolling next-12-months series (currentMonth .. +11 months)
    // Uses seasonal amounts from `lastCycleEvents` for uneven payers (Bouvet 3.00 May / 0.70 Nov)
    // so both monthly seasonal bars and the 12-month sum match `projectedAnnualNetNok`!
    if (shares > 0 && annualOrdinaryDps > 0) {
      const coveredRollingMonths = new Set<string>();

      // 1. Already-received ordinary dividend in current month goes to received*
      if (currentMonthReceivedOrdinaryNet > 0 || currentMonthReceivedOrdinaryGross > 0) {
        const curBucket = rollingMap.get(currentMonthKey);
        if (curBucket) {
          curBucket.receivedNetNok = roundTo(
            curBucket.receivedNetNok + currentMonthReceivedOrdinaryNet,
            2
          );
          curBucket.receivedGrossNok = roundTo(
            curBucket.receivedGrossNok + currentMonthReceivedOrdinaryGross,
            2
          );
        }
        coveredRollingMonths.add(currentMonthKey);
      }

      if (
        lastCycleEvents.length === cadence &&
        divConfig?.annual_ordinary_dps_override == null
      ) {
        // Seasonal projection using exact per-installment amounts from the latest full cycle
        for (const ev of lastCycleEvents) {
          const evPay = ev.payDate ?? addDaysIso(ev.exDate, 14);
          const calMonthIdx = Number(evPay.slice(5, 7)) - 1;
          const mappedKey = rollingKeyByCalendarMonth.get(calMonthIdx);
          if (!mappedKey || coveredRollingMonths.has(mappedKey)) continue;

          const bucket = rollingMap.get(mappedKey);
          if (bucket) {
            const evGrossNok = shares * ev.amount * fx;
            const evNetNok = evGrossNok * netFactor;
            bucket.expectedNetNok = roundTo(bucket.expectedNetNok + evNetNok, 2);
            bucket.expectedGrossNok = roundTo(bucket.expectedGrossNok + evGrossNok, 2);
          }
        }
      } else {
        const perPayoutGrossNok = projectedAnnualGrossNok / cadence;
        const perPayoutNetNok = projectedAnnualNetNok / cadence;

        // 2. Collect upcoming ordinary payout months in rolling window from calendar events
        const expectedRollingMonths: string[] = [];
        const companyCalendarUpcoming = calendar.filter(
          (ev) =>
            ev.ticker === company.ticker &&
            !ev.isExtraordinary &&
            !ev.confirmed &&
            rollingMap.has(ev.payDate.slice(0, 7))
        );
        for (const ev of companyCalendarUpcoming) {
          if (coveredRollingMonths.size + expectedRollingMonths.length >= cadence) break;
          const mKey = ev.payDate.slice(0, 7);
          if (!coveredRollingMonths.has(mKey) && !expectedRollingMonths.includes(mKey)) {
            expectedRollingMonths.push(mKey);
          }
        }

        // 3. Fill remaining cadence slots from historical ordinary payout months
        if (coveredRollingMonths.size + expectedRollingMonths.length < cadence && regularEvents.length > 0) {
          const recentHistory = [...regularEvents].reverse();
          for (const ev of recentHistory) {
            if (coveredRollingMonths.size + expectedRollingMonths.length >= cadence) break;
            const evPay = ev.payDate ?? addDaysIso(ev.exDate, 14);
            const calMonthIdx = Number(evPay.slice(5, 7)) - 1;
            const mappedKey = rollingKeyByCalendarMonth.get(calMonthIdx);
            if (
              mappedKey &&
              !coveredRollingMonths.has(mappedKey) &&
              !expectedRollingMonths.includes(mappedKey)
            ) {
              expectedRollingMonths.push(mappedKey);
            }
          }
        }

        // 4. Fill any remaining cadence slots evenly by `12 / cadence` months when history is sparse
        if (coveredRollingMonths.size + expectedRollingMonths.length < cadence) {
          const stepMonths = Math.max(1, Math.round(12 / cadence));
          let anchorIdx = 0;
          if (expectedRollingMonths.length > 0) {
            anchorIdx = Math.max(0, rollingMonthKeys.indexOf(expectedRollingMonths[0]));
          } else if (coveredRollingMonths.size > 0) {
            anchorIdx = 0;
          } else {
            anchorIdx = Math.min(11, stepMonths - 1);
          }
          for (let step = 0; step < 12; step += 1) {
            if (coveredRollingMonths.size + expectedRollingMonths.length >= cadence) break;
            const candidateKey = rollingMonthKeys[(anchorIdx + step * stepMonths) % 12];
            if (!coveredRollingMonths.has(candidateKey) && !expectedRollingMonths.includes(candidateKey)) {
              expectedRollingMonths.push(candidateKey);
            }
          }
        }

        for (const mKey of expectedRollingMonths) {
          const bucket = rollingMap.get(mKey);
          if (bucket) {
            bucket.expectedNetNok = roundTo(bucket.expectedNetNok + perPayoutNetNok, 2);
            bucket.expectedGrossNok = roundTo(bucket.expectedGrossNok + perPayoutGrossNok, 2);
          }
        }
      }
    }

    // Dividend changes detection
    const companyChanges = detectDividendChangesForCompany({
      company,
      events,
      frequency,
      referenceDateIso: todayIso,
    });
    recentChanges.push(...companyChanges);

    const yieldSpreadNetPct =
      yieldOnCostNetPct !== null && currentYieldNetPct !== null
        ? roundTo(yieldOnCostNetPct - currentYieldNetPct, 2)
        : null;
    const yieldSpreadGrossPct =
      yieldOnCostGrossPct !== null && currentYieldGrossPct !== null
        ? roundTo(yieldOnCostGrossPct - currentYieldGrossPct, 2)
        : null;

    stocks.push({
      ticker: company.ticker,
      name: company.name,
      sector: company.sector,
      country: company.country,
      currency: company.currency,
      status: effectiveCompanyStatus,
      shares,
      fxRateToNok: roundTo(fx, 4),
      frequency,
      withholdingTaxPct,
      withholdingTaxSource,
      annualOrdinaryDps: roundTo(annualOrdinaryDps, 4),
      annualExtraordinaryDps: roundTo(annualExtraordinaryDps, 4),
      currentPrice,
      gavLocal,
      currentYieldGrossPct,
      currentYieldNetPct,
      yieldOnCostGrossPct,
      yieldOnCostNetPct,
      yieldSpreadNetPct,
      yieldSpreadGrossPct,
      dividendCagr3yPct,
      dividendCagr5yPct,
      payoutRatioEpsPct,
      payoutRatioFcfPct,
      projectedAnnualGrossNok,
      projectedAnnualNetNok,
      receivedYtdGrossNok: roundTo(receivedYtdGross, 2),
      receivedYtdNetNok: roundTo(receivedYtdNet, 2),
      receivedLtmGrossNok: roundTo(receivedLtmGross, 2),
      receivedLtmNetNok: roundTo(receivedLtmNet, 2),
      receivedAllTimeGrossNok: roundTo(receivedAllGross, 2),
      receivedAllTimeNetNok: roundTo(receivedAllNet, 2),
      nextExDate,
      nextPayDate,
      nextDps,
      nextIsExtraordinary,
      nextIsEstimated,
    });
  }

  stocks.sort((a, b) => b.projectedAnnualNetNok - a.projectedAnnualNetNok);
  calendar.sort((a, b) => a.exDate.localeCompare(b.exDate));
  recentChanges.sort((a, b) => b.date.localeCompare(a.date));

  const portfolioYieldOnCostNetPct =
    totalCostBasisNok > 0 ? roundTo((totalProjectedNetNok / totalCostBasisNok) * 100, 2) : 0;
  const portfolioYieldOnCostGrossPct =
    totalCostBasisNok > 0 ? roundTo((totalProjectedGrossNok / totalCostBasisNok) * 100, 2) : 0;
  const portfolioCurrentYieldNetPct =
    totalEquityValueNok > 0 ? roundTo((totalProjectedNetNok / totalEquityValueNok) * 100, 2) : 0;
  const portfolioCurrentYieldGrossPct =
    totalEquityValueNok > 0 ? roundTo((totalProjectedGrossNok / totalEquityValueNok) * 100, 2) : 0;

  const weightedDividendGrowthPct =
    weightedGrowthDen > 0 ? roundTo(weightedGrowthNum / weightedGrowthDen, 2) : null;

  const summary: DividendsSummaryTotals = {
    projectedAnnualNetNok: roundTo(totalProjectedNetNok, 2),
    projectedAnnualGrossNok: roundTo(totalProjectedGrossNok, 2),
    monthlyAverageNetNok: roundTo(totalProjectedNetNok / 12, 2),
    monthlyAverageGrossNok: roundTo(totalProjectedGrossNok / 12, 2),
    receivedYtdNetNok: roundTo(totalReceivedYtdNetNok, 2),
    receivedYtdGrossNok: roundTo(totalReceivedYtdGrossNok, 2),
    receivedLtmNetNok: roundTo(totalReceivedLtmNetNok, 2),
    receivedLtmGrossNok: roundTo(totalReceivedLtmGrossNok, 2),
    receivedAllTimeNetNok: roundTo(totalReceivedAllTimeNetNok, 2),
    receivedAllTimeGrossNok: roundTo(totalReceivedAllTimeGrossNok, 2),
    portfolioYieldOnCostNetPct,
    portfolioYieldOnCostGrossPct,
    portfolioCurrentYieldNetPct,
    portfolioCurrentYieldGrossPct,
    yieldSpreadNetPct: roundTo(portfolioYieldOnCostNetPct - portfolioCurrentYieldNetPct, 2),
    yieldSpreadGrossPct: roundTo(portfolioYieldOnCostGrossPct - portfolioCurrentYieldGrossPct, 2),
    weightedDividendGrowthPct,
    dividendPayersCount: stocks.filter((s) => s.shares > 0 && s.annualOrdinaryDps > 0).length,
  };

  const byCompanySlices: ExposureSlice[] = Array.from(byCompanyBuckets.values())
    .filter((b) => b.valueNok > 0)
    .map((b) => ({
      label: b.label,
      fullLabel: b.fullLabel,
      valueNok: roundTo(b.valueNok, 2),
      weightPct:
        totalProjectedNetNok > 0 ? roundTo((b.valueNok / totalProjectedNetNok) * 100, 2) : 0,
    }))
    .sort((a, b) => b.valueNok - a.valueNok);

  const buildSlices = (map: Map<string, number>): ExposureSlice[] =>
    Array.from(map.entries())
      .filter(([, v]) => v > 0)
      .map(([label, valueNok]) => ({
        label,
        valueNok: roundTo(valueNok, 2),
        weightPct:
          totalProjectedNetNok > 0 ? roundTo((valueNok / totalProjectedNetNok) * 100, 2) : 0,
      }))
      .sort((a, b) => b.valueNok - a.valueNok);

  const defaultGrowth =
    input.snowballOptions?.annualGrowthPct ??
    (weightedDividendGrowthPct !== null
      ? Math.max(0, Math.min(20, weightedDividendGrowthPct))
      : 6);

  const snowball = computeDividendSnowball({
    baseAnnualNetNok: summary.projectedAnnualNetNok,
    baseAnnualGrossNok: summary.projectedAnnualGrossNok,
    annualGrowthPct: defaultGrowth,
    dripEnabled: input.snowballOptions?.dripEnabled ?? true,
    portfolioYieldPct:
      input.snowballOptions?.portfolioYieldPct ?? (portfolioCurrentYieldNetPct || 4.0),
    years: input.snowballOptions?.years ?? 10,
    startYear: currentYear,
  });

  // #25: Optional BSU & High-Yield savings interest bonus for combined passive income view
  const savingsAccounts = (input.accounts ?? []).filter((a) => a.category === 'savings');
  let bsuAnnualInterestNok = 0;
  let highYieldAnnualInterestNok = 0;
  let highYieldMonthlyAverageNok = 0;

  for (const acc of savingsAccounts) {
    const accFx =
      acc.currency.toUpperCase() === 'NOK'
        ? 1
        : input.fxRates.rates[acc.currency.toUpperCase()] ?? 1;
    const balanceNok = Math.max(0, acc.cash * accFx);
    const ratePct = getEffectiveRateForDate(acc, todayIso);
    if (balanceNok <= 0 || ratePct <= 0) continue;

    const annualInt = balanceNok * (ratePct / 100);
    if (acc.type.trim().toUpperCase() === 'BSU') {
      bsuAnnualInterestNok += annualInt;
    } else {
      highYieldAnnualInterestNok += annualInt;
      const effMonthlyRate = Math.pow(1 + ratePct / 100, 1 / 12) - 1;
      highYieldMonthlyAverageNok += balanceNok * effMonthlyRate;
    }
  }

  const savingsAccountIds = new Set(savingsAccounts.map((a) => a.id));
  const bookedInterestByMonth = new Map<string, number>();
  let receivedYtdInterestNok = 0;
  let receivedLtmInterestNok = 0;
  let receivedAllTimeInterestNok = 0;

  for (const tx of input.transactions) {
    if (tx.type !== 'interest' || !savingsAccountIds.has(tx.account_id)) continue;
    const amountNok = (tx.shares > 0 ? tx.shares : 1) * tx.price * (tx.fx_rate > 0 ? tx.fx_rate : 1);
    receivedAllTimeInterestNok += amountNok;
    if (tx.date >= ltmStartIso && tx.date <= todayIso) {
      receivedLtmInterestNok += amountNok;
    }
    if (tx.date >= ytdStartIso && tx.date <= todayIso) {
      receivedYtdInterestNok += amountNok;
      const mk = tx.date.slice(0, 7);
      bookedInterestByMonth.set(mk, (bookedInterestByMonth.get(mk) ?? 0) + amountNok);
    }
  }

  const monthlyRolling12InterestNok: Record<string, number> = {};
  for (const mk of rollingMonthKeys) {
    const isJan = mk.endsWith('-01');
    const val = highYieldMonthlyAverageNok + (isJan ? bsuAnnualInterestNok : 0);
    monthlyRolling12InterestNok[mk] = roundTo(val, 2);
  }

  const monthlyCalendarInterestNok: Record<string, number> = {};
  for (let m = 0; m < 12; m += 1) {
    const mk = `${currentYear}-${String(m + 1).padStart(2, '0')}`;
    if (mk <= currentMonthKey) {
      monthlyCalendarInterestNok[mk] = roundTo(bookedInterestByMonth.get(mk) ?? 0, 2);
    } else {
      const val = highYieldMonthlyAverageNok + (m === 0 ? bsuAnnualInterestNok : 0);
      monthlyCalendarInterestNok[mk] = roundTo(val, 2);
    }
  }

  const savingsInterestBonus: SavingsInterestDividendBonus = {
    annualProjectedInterestNok: roundTo(bsuAnnualInterestNok + highYieldAnnualInterestNok, 2),
    bsuAnnualInterestNok: roundTo(bsuAnnualInterestNok, 2),
    highYieldAnnualInterestNok: roundTo(highYieldAnnualInterestNok, 2),
    highYieldMonthlyAverageNok: roundTo(highYieldMonthlyAverageNok, 2),
    receivedYtdInterestNok: roundTo(receivedYtdInterestNok, 2),
    receivedLtmInterestNok: roundTo(receivedLtmInterestNok, 2),
    receivedAllTimeInterestNok: roundTo(receivedAllTimeInterestNok, 2),
    monthlyRolling12InterestNok,
    monthlyCalendarInterestNok,
  };

  return {
    dataSource: input.dataSource,
    summary,
    stocks,
    monthlySeries: Array.from(monthlyMap.values()),
    monthlyRolling12Series: Array.from(rollingMap.values()),
    savingsInterestBonus,
    calendar,
    recentChanges,
    distribution: {
      byCompany: byCompanySlices,
      bySector: buildSlices(bySectorBuckets),
    },
    snowball,
    fxRates: input.fxRates,
  };
}

/**
 * Converts recent dividend changes into FollowUpItem alerts for the Dashboard cockpit.
 */
export function buildDividendChangeFollowUps(changes: DividendChangeEvent[]): FollowUpItem[] {
  return changes.slice(0, 6).map((chg) => ({
    id: `followup-${chg.id}`,
    type: 'dividend_change',
    severity: chg.changeType === 'cut' ? 'high' : 'low',
    ticker: chg.ticker,
    companyName: chg.companyName,
    title:
      chg.changeType === 'increase'
        ? `Utbytteøkning (+${chg.changePct?.toFixed(1) ?? ''}%)`
        : chg.changeType === 'cut'
          ? `Utbyttekutt (${chg.changePct?.toFixed(1) ?? ''}%)`
          : 'Ekstraordinært utbytte',
    description: chg.summary,
    href: '/dividends',
    date: chg.date,
  }));
}
