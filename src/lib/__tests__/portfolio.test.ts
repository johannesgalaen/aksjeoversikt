import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildActualPortfolioTwrSeries,
  buildPortfolioPerformanceSeries,
  computePortfolioState,
  computeTransactionLedgers,
} from '../portfolio';
import {
  addCompany,
  appendTransaction,
  readCompany,
  readThesis,
  writeAccounts,
} from '../storage';
import type {
  Account,
  CompanyConfig,
  CompanyQuartersFile,
  FxHistoryResult,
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
      is_evaluated: true,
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

  it('decomposes daily & unrealized NOK gains into exact Price + FX effects (#8) and splits stocks/indexFunds/BSU/savings (#13)', () => {
    const fxWithPrev: FxRatesResult = {
      base: 'NOK',
      rates: { NOK: 1, USD: 11.0 },
      previousRates: { NOK: 1, USD: 10.5 }, // +0.50 NOK/USD daily FX move
      dailyChangePct: { NOK: 0, USD: 4.762 },
      updatedAt: '2026-12-26T10:00:00Z',
      source: 'live',
      isStale: false,
    };

    const companiesWithFund: CompanyConfig[] = [
      ...baseCompanies,
      {
        ticker: 'GLOB-IDX',
        name: 'Global Indeksfond',
        exchange: 'ISE',
        currency: 'NOK',
        sector: 'Indeksfond',
        country: 'Global',
        status: 'portfolio',
        asset_type: 'index_fund',
        next_earnings_date: '2027-01-10',
        tags: [],
      },
    ];

    const txsWithFund: Transaction[] = [
      ...baseTransactions,
      {
        id: '6',
        date: '2025-02-01',
        account_id: 'nordnet-ask',
        ticker: 'GLOB-IDX',
        type: 'opening_balance',
        shares: 100,
        price: 100,
        currency: 'NOK',
        fx_rate: 1,
        fee: 0,
        note: '',
      },
    ];

    const quotesWithFund: Record<string, MarketQuote> = {
      ...baseQuotes,
      'GLOB-IDX': {
        ticker: 'GLOB-IDX',
        price: 120,
        previousClose: 120,
        dailyChange: 0,
        dailyChangePct: 0,
        currency: 'NOK',
        updatedAt: '2026-12-26T10:00:00Z',
        source: 'live',
        isStale: false,
      },
    };

    // Give the index fund a stale thesis to prove #13 excludes index_fund from single-stock followUps
    const fundStaleThesis: ThesisDocument = {
      frontmatter: {
        ticker: 'GLOB-IDX',
        status: 'portfolio',
        conviction: 'Middels',
        target_weight_pct: 0,
        last_updated: '2025-01-01',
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

    const state = computePortfolioState({
      accounts: baseAccounts,
      transactions: txsWithFund,
      companies: companiesWithFund,
      theses: { 'GLOB-IDX': fundStaleThesis },
      valuations: {},
      quarters: {},
      quotes: quotesWithFund,
      fxRates: fxWithPrev,
      referenceDate: new Date('2026-12-26T12:00:00Z'),
    });

    // MSFT: 10 shares, GAV = 400 USD @ 10.50 FX (= 42,000 NOK), price = 450 USD (prev 445 USD), FX = 11.00 (prev 10.50)
    // Current value = 10 * 450 * 11.00 = 49,500 NOK; Prev value = 10 * 445 * 10.50 = 46,725 NOK
    // Total dailyChangeNok = +2,775 NOK
    //   dailyPriceEffectNok = 10 * (450 - 445) * 10.50 = +525 NOK
    //   dailyFxEffectNok = 2,775 - 525 = +2,250 NOK (= 10 * 450 * 0.50)
    const msft = state.holdings.find((h) => h.ticker === 'MSFT')!;
    expect(msft.dailyChangeNok).toBeCloseTo(2775, 2);
    expect(msft.dailyPriceEffectNok).toBeCloseTo(525, 2);
    expect(msft.dailyFxEffectNok).toBeCloseTo(2250, 2);
    expect(msft.dailyPriceEffectNok + msft.dailyFxEffectNok).toBeCloseTo(msft.dailyChangeNok, 2);

    // Unrealized decomposition for MSFT:
    //   Total unrealized = 49,500 - 42,000 = +7,500 NOK
    //   Local price gain = 10 * (450 - 400) = +500 USD => +12.50%
    //   Price gain at current FX = 500 * 11.00 = +5,500 NOK
    //   FX gain on original cost = 4,000 * (11.00 - 10.50) = +2,000 NOK => +4.76%
    expect(msft.unrealizedGainNok).toBeCloseTo(7500, 2);
    expect(msft.unrealizedPriceGainNok).toBeCloseTo(5500, 2);
    expect(msft.unrealizedFxGainNok).toBeCloseTo(2000, 2);
    expect(msft.unrealizedPriceGainNok + msft.unrealizedFxGainNok).toBeCloseTo(
      msft.unrealizedGainNok,
      2
    );
    expect(msft.unrealizedLocalGainPct).toBeCloseTo(12.5, 2);
    expect(msft.unrealizedFxGainPct).toBeCloseTo(((11.0 - 10.5) / 10.5) * 100, 2);

    // Portfolio summary invariants (#8)
    expect(state.summary.dailyPriceEffectNok + state.summary.dailyFxEffectNok).toBeCloseTo(
      state.summary.dailyChangeNok,
      2
    );
    expect(
      state.summary.totalUnrealizedPriceGainNok + state.summary.totalUnrealizedFxGainNok
    ).toBeCloseTo(state.summary.totalUnrealizedGainNok, 2);

    // #13 Allocation breakdown: stocks vs index funds, BSU vs high-yield savings
    expect(state.summary.stocksValueNok).toBeCloseTo(93_000, 2); // EQNR 43.5k + MSFT 49.5k
    expect(state.summary.indexFundsValueNok).toBeCloseTo(12_000, 2); // GLOB-IDX 100*120
    expect(state.summary.stocksValueNok + state.summary.indexFundsValueNok).toBeCloseTo(
      state.summary.equityValueNok,
      2
    );
    expect(state.summary.bsuCashNok).toBeCloseTo(165_000, 2);
    expect(state.summary.highYieldSavingsCashNok).toBeCloseTo(92_000, 2);
    expect(state.summary.bsuCashNok + state.summary.highYieldSavingsCashNok).toBeCloseTo(
      state.summary.savingsCashNok,
      2
    );

    // #13 Index funds are excluded from single-stock followUps (no stale_thesis or upcoming_earnings)
    expect(state.followUps.filter((f) => f.ticker === 'GLOB-IDX')).toHaveLength(0);
  });

  it('builds actual_twr starting strictly at trackingStartDate, handles <2 days honestly, and has 0% fake return on mid-period buys/FX (#14)', () => {
    const usdHist: PriceHistoryResult = {
      ticker: 'MSFT',
      range: '1Y',
      currency: 'USD',
      points: [
        // Prior dates BEFORE trackingStartDate — MUST NEVER appear in actual_twr!
        { date: '2026-01-02', open: 350, high: 350, low: 350, close: 350, volume: 100 },
        { date: '2026-05-01', open: 390, high: 390, low: 390, close: 390, volume: 100 },
        // On & after trackingStartDate (2026-06-01)
        { date: '2026-06-01', open: 400, high: 400, low: 400, close: 400, volume: 100 },
        { date: '2026-06-02', open: 400, high: 400, low: 400, close: 400, volume: 100 },
        { date: '2026-06-03', open: 440, high: 440, low: 440, close: 440, volume: 100 }, // +10% price
      ],
      startDate: '2026-01-02',
      endDate: '2026-06-03',
      totalChangePct: 25.71,
      cagrPct: 25.71,
      source: 'live',
      isStale: false,
    };

    const usdFxHist: FxHistoryResult = {
      currency: 'USD',
      range: '1Y',
      points: [
        { date: '2026-06-01', rate: 10.0 },
        { date: '2026-06-02', rate: 10.0 },
        { date: '2026-06-03', rate: 10.0 },
      ],
      source: 'live',
      isStale: false,
    };

    const txs: Transaction[] = [
      {
        id: 'tx-open',
        date: '2026-06-01',
        account_id: 'nordnet-af',
        ticker: 'MSFT',
        type: 'opening_balance',
        shares: 10,
        price: 400,
        currency: 'USD',
        fx_rate: 10,
        fee: 0,
        note: '',
      },
      {
        // Big mid-period buy on a flat price day -> MUST cause 0.00% return on 2026-06-02!
        id: 'tx-buy',
        date: '2026-06-02',
        account_id: 'nordnet-af',
        ticker: 'MSFT',
        type: 'buy',
        shares: 40,
        price: 400,
        currency: 'USD',
        fx_rate: 10,
        fee: 0,
        note: '',
      },
    ];

    const state = computePortfolioState({
      accounts: baseAccounts,
      transactions: txs,
      companies: baseCompanies,
      theses: {},
      valuations: {},
      quarters: {},
      quotes: baseQuotes,
      fxRates: baseFx,
      referenceDate: new Date('2026-06-03T12:00:00Z'),
    });

    const actual = buildActualPortfolioTwrSeries({
      holdings: state.holdings,
      transactions: txs,
      range: '1Y',
      holdingHistories: { MSFT: usdHist },
      osebxHistory: null,
      sp500History: null,
      fxRates: baseFx,
      fxHistories: { USD: usdFxHist },
      referenceDate: new Date('2026-06-03T12:00:00Z'),
    });

    expect(actual.mode).toBe('actual_twr');
    expect(actual.trackingStartDate).toBe('2026-06-01');
    expect(actual.hasSufficientHistory).toBe(true);
    expect(actual.points.map((p) => p.date)).toEqual(['2026-06-01', '2026-06-02', '2026-06-03']);
    // Never plots before trackingStartDate
    expect(actual.points[0].date).toBe('2026-06-01');
    // Day 2 massive 4x buy on flat price -> 0.00% TWR return
    expect(actual.points[1].portfolioReturnPct).toBeCloseTo(0, 2);
    // Day 3 +10% price move -> exact +10.00% TWR return
    expect(actual.points[2].portfolioReturnPct).toBeCloseTo(10, 2);

    // Same-day import (< 2 trading days since trackingStartDate) -> honest hasSufficientHistory: false
    const sameDayTxs: Transaction[] = [
      {
        id: 'tx-today',
        date: '2026-06-03',
        account_id: 'nordnet-af',
        ticker: 'MSFT',
        type: 'opening_balance',
        shares: 10,
        price: 440,
        currency: 'USD',
        fx_rate: 10,
        fee: 0,
        note: '',
      },
    ];
    const insufficient = buildActualPortfolioTwrSeries({
      holdings: state.holdings,
      transactions: sameDayTxs,
      range: '1Y',
      holdingHistories: { MSFT: usdHist },
      osebxHistory: null,
      sp500History: null,
      fxRates: baseFx,
      fxHistories: { USD: usdFxHist },
      referenceDate: new Date('2026-06-03T12:00:00Z'),
    });
    expect(insufficient.mode).toBe('actual_twr');
    expect(insufficient.trackingStartDate).toBe('2026-06-03');
    expect(insufficient.hasSufficientHistory).toBe(false);
    expect(insufficient.points).toEqual([]);
  });

  it('enforces hard watchlist/portfolio invariant: owned shares NEVER appear in watchlist and buy auto-promotes company.yaml (#27)', async () => {
    // 1. Even if company.yaml has stale status: 'watchlist' while shares > 0, watchlist MUST exclude it
    const staleWatchlistCompanies: CompanyConfig[] = baseCompanies.map((c) =>
      c.ticker === 'EQNR.OL' ? { ...c, status: 'watchlist' as const } : c
    );
    const state = computePortfolioState({
      accounts: baseAccounts,
      transactions: baseTransactions,
      companies: staleWatchlistCompanies,
      theses: {},
      valuations: {},
      quarters: {},
      quotes: baseQuotes,
      fxRates: baseFx,
      referenceDate: new Date('2026-12-26T12:00:00Z'),
    });

    expect(state.holdings.some((h) => h.ticker === 'EQNR.OL')).toBe(true);
    expect(state.watchlist.some((w) => w.ticker === 'EQNR.OL')).toBe(false);
    // EVO.ST has 0 shares -> still appears in watchlist
    expect(state.watchlist.some((w) => w.ticker === 'EVO.ST')).toBe(true);

    // 2. appendTransaction(buy) on disk auto-promotes watchlist company.yaml & thesis.md -> portfolio
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aksjeoversikt-promote-'));
    try {
      await fs.mkdir(path.join(tmpDir, 'companies'), { recursive: true });
      await writeAccounts([baseAccounts[0]], tmpDir);
      await addCompany(
        {
          ticker: 'EVO.ST',
          name: 'Evolution AB',
          exchange: 'STO',
          currency: 'SEK',
          sector: 'Gaming',
          country: 'Sverige',
          status: 'watchlist',
        },
        tmpDir
      );
      expect((await readCompany('EVO.ST', tmpDir))?.status).toBe('watchlist');

      await appendTransaction(
        {
          date: '2026-12-26',
          account_id: 'nordnet-ask',
          ticker: 'EVO.ST',
          type: 'buy',
          shares: 10,
          price: 900,
          currency: 'SEK',
          fx_rate: 1.02,
          fee: 49,
          note: 'Første kjøp',
        },
        tmpDir
      );

      expect((await readCompany('EVO.ST', tmpDir))?.status).toBe('portfolio');
      expect((await readThesis('EVO.ST', tmpDir))?.frontmatter.status).toBe('portfolio');
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
