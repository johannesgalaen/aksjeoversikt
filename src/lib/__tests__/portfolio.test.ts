import { describe, expect, it } from 'vitest';
import {
  buildPortfolioPerformanceSeries,
  computePortfolioState,
  computeTransactionLedgers,
} from '../portfolio';
import type {
  Account,
  CompanyConfig,
  CompanyQuartersFile,
  FxRatesResult,
  MarketQuote,
  PriceHistoryResult,
  ThesisDocument,
  Transaction,
  ValuationConfig,
} from '../types';

const baseFx: FxRatesResult = {
  base: 'NOK',
  rates: { NOK: 1, USD: 11.0, SEK: 1.02, EUR: 11.75 },
  updatedAt: '2026-12-26T10:00:00Z',
  source: 'live',
  isStale: false,
};

const baseAccounts: Account[] = [
  {
    id: 'nordnet-ask',
    name: 'Nordnet ASK',
    provider: 'Nordnet',
    type: 'ASK',
    category: 'investment',
    currency: 'NOK',
    cash: 28500,
  },
  {
    id: 'nordnet-af',
    name: 'Nordnet AF',
    provider: 'Nordnet',
    type: 'AF',
    category: 'investment',
    currency: 'NOK',
    cash: 14200,
  },
  {
    id: 'bsu',
    name: 'BSU',
    provider: 'SpareBank 1',
    type: 'BSU',
    category: 'savings',
    currency: 'NOK',
    cash: 165000,
    interest_rate_pct: 6.45,
  },
  {
    id: 'hoyrente',
    name: 'Høyrentekonto',
    provider: 'Bulder Bank',
    type: 'SAVINGS',
    category: 'savings',
    currency: 'NOK',
    cash: 92000,
    interest_rate_pct: 4.85,
  },
];

const baseCompanies: CompanyConfig[] = [
  {
    ticker: 'EQNR.OL',
    name: 'Equinor ASA',
    exchange: 'OSE',
    currency: 'NOK',
    sector: 'Energi',
    country: 'Norge',
    status: 'portfolio',
    next_earnings_date: '2027-01-20',
    tags: [],
  },
  {
    ticker: 'MSFT',
    name: 'Microsoft Corp.',
    exchange: 'NASDAQ',
    currency: 'USD',
    sector: 'Teknologi',
    country: 'USA',
    status: 'portfolio',
    next_earnings_date: '2027-01-27',
    tags: [],
  },
  {
    ticker: 'EVO.ST',
    name: 'Evolution AB',
    exchange: 'STO',
    currency: 'SEK',
    sector: 'Teknologi & Gaming',
    country: 'Sverige',
    status: 'watchlist',
    next_earnings_date: '2027-01-29',
    tags: [],
  },
];

const baseTransactions: Transaction[] = [
  {
    id: '1',
    date: '2025-01-10',
    account_id: 'nordnet-ask',
    ticker: 'EQNR.OL',
    type: 'opening_balance',
    shares: 100,
    price: 280,
    currency: 'NOK',
    fx_rate: 1,
    fee: 0,
    note: '',
  },
  {
    id: '2',
    date: '2025-03-10',
    account_id: 'nordnet-ask',
    ticker: 'EQNR.OL',
    type: 'buy',
    shares: 100,
    price: 260,
    currency: 'NOK',
    fx_rate: 1,
    fee: 50,
    note: '',
  },
  {
    id: '3',
    date: '2025-05-15',
    account_id: 'nordnet-ask',
    ticker: 'EQNR.OL',
    type: 'dividend',
    shares: 200,
    price: 4,
    currency: 'NOK',
    fx_rate: 1,
    fee: 0,
    note: '',
  },
  {
    id: '4',
    date: '2025-08-01',
    account_id: 'nordnet-ask',
    ticker: 'EQNR.OL',
    type: 'sell',
    shares: 50,
    price: 300,
    currency: 'NOK',
    fx_rate: 1,
    fee: 50,
    note: '',
  },
  {
    id: '5',
    date: '2025-01-10',
    account_id: 'nordnet-af',
    ticker: 'MSFT',
    type: 'opening_balance',
    shares: 10,
    price: 400,
    currency: 'USD',
    fx_rate: 10.5,
    fee: 0,
    note: '',
  },
];

const baseQuotes: Record<string, MarketQuote> = {
  'EQNR.OL': {
    ticker: 'EQNR.OL',
    price: 290,
    previousClose: 285,
    dailyChange: 5,
    dailyChangePct: 1.75,
    currency: 'NOK',
    updatedAt: '2026-12-26T10:00:00Z',
    source: 'live',
    isStale: false,
  },
  MSFT: {
    ticker: 'MSFT',
    price: 450,
    previousClose: 445,
    dailyChange: 5,
    dailyChangePct: 1.12,
    currency: 'USD',
    updatedAt: '2026-12-26T10:00:00Z',
    source: 'live',
    isStale: false,
  },
  'EVO.ST': {
    ticker: 'EVO.ST',
    price: 990,
    previousClose: 1000,
    dailyChange: -10,
    dailyChangePct: -1.0,
    currency: 'SEK',
    updatedAt: '2026-12-26T10:00:00Z',
    source: 'live',
    isStale: false,
  },
};

describe('transaction ledger & GAV accounting', () => {
  it('calculates GAV, realized gain, unrealized gain, dividends, and FX accurately', () => {
    const ledgers = computeTransactionLedgers(baseTransactions);
    const eqnr = ledgers['EQNR.OL'];

    // Opening 100*280 = 28,000; Buy 100*260 + 50 = 26,050 -> total 54,050 / 200 = 270.25 GAV
    // Sell 50 @ 300 - 50 fee = 14,950 proceeds vs 50 * 270.25 = 13,512.50 cost -> realized = +1,437.50
    // Remaining: 150 shares @ 270.25 GAV -> remaining cost = 40,537.50
    expect(eqnr.shares).toBe(150);
    expect(eqnr.costBasisNok).toBeCloseTo(40537.5, 2);
    expect(eqnr.realizedGainNok).toBeCloseTo(1437.5, 2);
    expect(eqnr.dividendsNok).toBeCloseTo(800, 2);

    const msft = ledgers.MSFT;
    expect(msft.shares).toBe(10);
    expect(msft.costBasisLocal).toBeCloseTo(4000, 2);
    expect(msft.costBasisNok).toBeCloseTo(42000, 2);
  });
});

describe('BSU & Høyrentekonto separation invariant', () => {
  it('includes savings in totalWealthWithSavingsNok while keeping equity weights and equity returns 100% invariant', () => {
    const common = {
      transactions: baseTransactions,
      companies: baseCompanies,
      theses: {},
      valuations: {},
      quarters: {},
      quotes: baseQuotes,
      fxRates: baseFx,
      referenceDate: new Date('2026-12-26T12:00:00Z'),
    };

    const withSavings = computePortfolioState({
      ...common,
      accounts: baseAccounts,
    });

    // Dramatically inflate BSU & Høyrente to prove zero leakage into equity metrics
    const inflatedAccounts: Account[] = baseAccounts.map((acc) =>
      acc.category === 'savings' ? { ...acc, cash: acc.cash + 5_000_000 } : acc
    );

    const withInflatedSavings = computePortfolioState({
      ...common,
      accounts: inflatedAccounts,
    });

    // Equity values: EQNR 150*290 = 43,500 NOK; MSFT 10*450*11 = 49,500 NOK -> Total equity = 93,000 NOK
    expect(withSavings.summary.equityValueNok).toBeCloseTo(93000, 2);
    expect(withSavings.summary.investmentCashNok).toBeCloseTo(42700, 2);
    expect(withSavings.summary.savingsCashNok).toBeCloseTo(257000, 2);
    expect(withSavings.summary.totalInvestmentValueNok).toBeCloseTo(135700, 2);
    expect(withSavings.summary.totalWealthWithSavingsNok).toBeCloseTo(392700, 2);

    // Inflating savings by 10,000,000 NOK (2 accounts * 5M) changes totalWealthWithSavingsNok ONLY
    expect(withInflatedSavings.summary.totalWealthWithSavingsNok).toBeCloseTo(10_392_700, 2);
    expect(withInflatedSavings.summary.equityValueNok).toBe(withSavings.summary.equityValueNok);
    expect(withInflatedSavings.summary.totalInvestmentValueNok).toBe(
      withSavings.summary.totalInvestmentValueNok
    );
    expect(withInflatedSavings.summary.totalUnrealizedGainPct).toBe(
      withSavings.summary.totalUnrealizedGainPct
    );
    expect(withInflatedSavings.summary.totalReturnPct).toBe(withSavings.summary.totalReturnPct);
    expect(withInflatedSavings.summary.dailyChangePct).toBe(withSavings.summary.dailyChangePct);

    // Equity weights sum to 100% and are completely identical regardless of BSU/savings balance
    const weightSum = withSavings.holdings.reduce((acc, h) => acc + h.weightPct, 0);
    expect(weightSum).toBeCloseTo(100, 1);
    expect(withInflatedSavings.holdings.map((h) => h.weightPct)).toEqual(
      withSavings.holdings.map((h) => h.weightPct)
    );
    expect(withInflatedSavings.exposures.sector).toEqual(withSavings.exposures.sector);
    expect(withInflatedSavings.exposures.currency).toEqual(withSavings.exposures.currency);
    expect(withInflatedSavings.exposures.country).toEqual(withSavings.exposures.country);
    expect(withInflatedSavings.exposures.account).toEqual(withSavings.exposures.account);
  });
});

describe('followUps and portfolio performance series', () => {
  it('generates follow-ups for unreviewed quarters, buy zones, stale theses (>150d), and upcoming earnings', () => {
    const staleThesis: ThesisDocument = {
      frontmatter: {
        ticker: 'EQNR.OL',
        status: 'portfolio',
        conviction: 'Høy',
        target_weight_pct: 50,
        last_updated: '2026-06-01', // > 150 days before 2026-12-26
      },
      content: '',
      sections: {
        coreThesis: '',
        moat: [],
        catalysts: [],
        risks: [],
        killCriteria: [],
        decisionLog: [],
        newsNotes: [],
      },
    };

    const unreviewedQuarters: CompanyQuartersFile = {
      ticker: 'EQNR.OL',
      currency: 'NOK',
      custom_kpis: [],
      quarters: [
        {
          period: '2026-Q3',
          date: '2026-10-28',
          revenue: 289500,
          yoy_growth_pct: 4.1,
          operating_margin_pct: 30.2,
          eps: 9.7,
          fcf: 31500,
          reviewed: false,
          thesis_impact: 'Styrket',
          kpis: {},
        },
      ],
    };

    const evoValuation: ValuationConfig = {
      ticker: 'EVO.ST',
      currency: 'SEK',
      active_model: 'driver',
      horizon_years: 4,
      current_price_override: 990,
      buy_below: 1020,
      sell_above: 1550,
      baseline: {
        revenue_per_share: 121,
        eps: 68.5,
        fcf_per_share: 64.2,
        net_debt_per_share: -42,
        shares_millions: 204,
      },
      probabilities: { bear: 30, base: 45, bull: 25 },
      driver_model: {
        metric: 'eps',
        multiple_label: 'P/E',
        scenarios: {
          bear: { metric_cagr_pct: 1, buyback_pct: 3, dividend_yield_pct: 3.5, exit_multiple: 11 },
          base: { metric_cagr_pct: 9, buyback_pct: 3.5, dividend_yield_pct: 3.5, exit_multiple: 15 },
          bull: { metric_cagr_pct: 14.5, buyback_pct: 4, dividend_yield_pct: 3.5, exit_multiple: 19 },
        },
      },
      dcf_model: {
        fcf_per_share: 64.2,
        growth_years_1_5_pct: 9.5,
        discount_rate_pct: 11,
        terminal_growth_pct: 2,
        net_debt_per_share: -42,
      },
      target_price_model: {
        dividend_yield_pct: 3.5,
        scenarios: { bear: 880, base: 1620, bull: 2550 },
      },
    };

    const state = computePortfolioState({
      accounts: baseAccounts,
      transactions: baseTransactions,
      companies: baseCompanies,
      theses: { 'EQNR.OL': staleThesis },
      valuations: { 'EVO.ST': evoValuation },
      quarters: { 'EQNR.OL': unreviewedQuarters },
      quotes: baseQuotes,
      fxRates: baseFx,
      referenceDate: new Date('2026-12-26T12:00:00Z'),
    });

    const types = state.followUps.map((f) => f.type);
    expect(types).toContain('unreviewed_quarter');
    expect(types).toContain('buy_zone');
    expect(types).toContain('stale_thesis');
    expect(types).toContain('upcoming_earnings');

    // Performance time series with OSEBX & S&P 500
    const mkHist = (ticker: string, start: number, end: number): PriceHistoryResult => ({
      ticker,
      range: '1Y',
      currency: 'NOK',
      points: [
        { date: '2026-01-02', open: start, high: start, low: start, close: start, volume: 100 },
        { date: '2026-12-26', open: end, high: end, low: end, close: end, volume: 100 },
      ],
      startDate: '2026-01-02',
      endDate: '2026-12-26',
      totalChangePct: ((end - start) / start) * 100,
      cagrPct: ((end - start) / start) * 100,
      source: 'live',
      isStale: false,
    });

    const perf = buildPortfolioPerformanceSeries({
      holdings: state.holdings,
      range: '1Y',
      holdingHistories: {
        'EQNR.OL': mkHist('EQNR.OL', 250, 290),
        MSFT: mkHist('MSFT', 400, 450),
      },
      osebxHistory: mkHist('OSEBX.OL', 1300, 1430),
      sp500History: mkHist('^GSPC', 5000, 5800),
    });

    expect(perf.points).toHaveLength(2);
    expect(perf.points[0].portfolioReturnPct).toBe(0);
    expect(perf.totalReturnPct).toBeGreaterThan(10);
    expect(perf.osebxReturnPct).toBeCloseTo(10, 1);
    expect(perf.sp500ReturnPct).toBeCloseTo(16, 1);
    expect(perf.isFallback).toBe(false);
  });
});
