import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildPortfolioPerformanceSeries } from '../portfolio';
import {
  computeAccruedInterestForPeriod,
  computeSavingsAccountMetrics,
  dailyRateFromAnnualPct,
} from '../savings';
import { accountSchema, savingsEventInputSchema } from '../schemas';
import {
  applySavingsEvent,
  ConflictError,
  createAccount,
  readAccounts,
  readTransactions,
  syncAutomaticSavingsInterest,
  ValidationError,
  writeAccounts,
} from '../storage';
import type { Account, FxRatesResult, PortfolioHolding, PriceHistoryResult, Transaction } from '../types';

const createdDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'aksjeoversikt-savings-'));
  createdDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (createdDirs.length > 0) {
    const dir = createdDirs.pop();
    if (dir) await fs.rm(dir, { recursive: true, force: true });
  }
});

const nokFx: FxRatesResult = {
  base: 'NOK',
  rates: { NOK: 1 },
  updatedAt: '2026-12-26T10:00:00Z',
  source: 'live',
  isStale: false,
};

describe('savings TWR, rate_history & interest reconciliation', () => {
  it('ensures large mid-period deposit/withdrawal causes 0% fake return in TWR', () => {
    const flatHolding: PortfolioHolding = {
      ticker: 'EQNR.OL',
      name: 'Equinor ASA',
      exchange: 'OSE',
      currency: 'NOK',
      sector: 'Energi',
      country: 'Norge',
      status: 'portfolio',
      asset_type: 'equity',
      shares: 100,
      gavLocal: 100,
      gavNok: 100,
      currentPrice: 100,
      fxRateToNok: 1,
      dailyChangeLocal: 0,
      dailyChangePct: 0,
      dailyChangeNok: 0,
      dailyPriceEffectNok: 0,
      dailyFxEffectNok: 0,
      marketValueLocal: 10000,
      marketValueNok: 10000,
      costBasisLocal: 10000,
      costBasisNok: 10000,
      unrealizedGainLocal: 0,
      unrealizedGainNok: 0,
      unrealizedPriceGainNok: 0,
      unrealizedFxGainNok: 0,
      unrealizedLocalGainPct: 0,
      unrealizedFxGainPct: 0,
      unrealizedGainPct: 0,
      realizedGainNok: 0,
      dividendsNok: 0,
      weightPct: 100,
      weightOfInvestmentPortfolioPct: 100,
      targetWeightPct: 100,
      weightDiffPct: 0,
      conviction: 'Høy',
      isEvaluated: true,
      weightedCagrPct: 10,
      marginOfSafetyPct: 10,
      triggerStatus: 'in_range',
      activeModel: 'driver',
      buyBelow: null,
      sellAbove: null,
      nextEarningsDate: null,
      unreviewedQuartersCount: 0,
      positionsByAccount: [],
      quoteSource: 'live',
      isStale: false,
    };

    const flatHistory: PriceHistoryResult = {
      ticker: 'EQNR.OL',
      range: '1M',
      currency: 'NOK',
      points: [
        { date: '2026-01-01', open: 100, high: 100, low: 100, close: 100, volume: 100 },
        { date: '2026-01-02', open: 100, high: 100, low: 100, close: 100, volume: 100 },
        { date: '2026-01-03', open: 100, high: 100, low: 100, close: 100, volume: 100 },
        { date: '2026-01-04', open: 100, high: 100, low: 100, close: 100, volume: 100 },
      ],
      startDate: '2026-01-01',
      endDate: '2026-01-04',
      totalChangePct: 0,
      cagrPct: 0,
      source: 'live',
      isStale: false,
    };

    // 0% interest savings account receiving a huge +500,000 NOK deposit on Jan 2 and -200,000 withdrawal on Jan 3
    const zeroRateSavings: Account = {
      id: 'hoyrente',
      name: 'Høyrente',
      provider: 'Bank',
      type: 'SAVINGS',
      category: 'savings',
      currency: 'NOK',
      cash: 400_000, // started at 100k, +500k deposit, -200k withdrawal = 400k
      interest_rate_pct: 0,
      opening_date: '2026-01-01',
    };

    const txs: Transaction[] = [
      {
        id: '1',
        date: '2026-01-02',
        account_id: 'hoyrente',
        ticker: 'CASH',
        type: 'deposit',
        shares: 1,
        price: 500_000,
        currency: 'NOK',
        fx_rate: 1,
        fee: 0,
        note: 'Stort innskudd',
      },
      {
        id: '2',
        date: '2026-01-03',
        account_id: 'hoyrente',
        ticker: 'CASH',
        type: 'withdrawal',
        shares: 1,
        price: 200_000,
        currency: 'NOK',
        fx_rate: 1,
        fee: 0,
        note: 'Stort uttak',
      },
    ];

    const perf = buildPortfolioPerformanceSeries({
      holdings: [flatHolding],
      range: '1M',
      holdingHistories: { 'EQNR.OL': flatHistory },
      osebxHistory: null,
      sp500History: null,
      savingsAccounts: [zeroRateSavings],
      transactions: txs,
      fxRates: nokFx,
      investmentCashNok: 0,
    });

    // Despite massive +500k deposit and -200k withdrawal, TWR return MUST be 0.00%
    expect(perf.points).toHaveLength(4);
    for (const pt of perf.points) {
      expect(pt.totalPortfolioReturnPct).toBeCloseTo(0, 2);
      expect(pt.portfolioReturnPct).toBeCloseTo(0, 2);
    }
    expect(perf.totalPortfolioReturnPct).toBeCloseTo(0, 2);
  });

  it('accrues daily compound interest across a mid-year rate_history change', () => {
    const acc: Account = {
      id: 'hoyrente',
      name: 'Høyrente',
      provider: 'Bulder',
      type: 'SAVINGS',
      category: 'savings',
      currency: 'NOK',
      cash: 100_000,
      interest_rate_pct: 4.0,
      opening_date: '2025-12-31',
      rate_history: [
        { effective_date: '2026-01-01', rate_pct: 6.0 },
        { effective_date: '2026-07-02', rate_pct: 4.0 },
      ],
    };

    const accrued = computeAccruedInterestForPeriod({
      account: acc,
      transactions: [],
      fromDateExclusive: '2025-12-31',
      toDateInclusive: '2026-12-31',
      startingPrincipalNok: 100_000,
      fxRateToNok: 1,
    });

    // 182 days at 6% + 183 days at 4%: geometric product ≈ (1.06^(182/365) * 1.04^(183/365) - 1) * 100,000 ≈ 4,992 kr
    const expectedFactor =
      Math.pow(1 + dailyRateFromAnnualPct(6.0), 182) *
      Math.pow(1 + dailyRateFromAnnualPct(4.0), 183);
    const expected = (expectedFactor - 1) * 100_000;

    expect(accrued).toBeCloseTo(expected, 0);
    expect(accrued).toBeGreaterThan(4800);
    expect(accrued).toBeLessThan(5200);
  });

  it('reconciles bank interest without double-counting previously accrued interest', async () => {
    const dir = await makeTempDir();
    await writeAccounts(
      [
        {
          id: 'bsu',
          name: 'BSU',
          provider: 'SpareBank 1',
          type: 'BSU',
          category: 'savings',
          currency: 'NOK',
          cash: 100_000,
          interest_rate_pct: 6.0,
          opening_date: '2025-12-31',
          last_reconciled_date: '2025-12-31',
          rate_history: [{ effective_date: '2025-12-31', rate_pct: 6.0 }],
        },
      ],
      dir
    );

    const rec = await applySavingsEvent(
      'bsu',
      {
        action: 'reconcile_interest',
        date: '2026-12-31',
        actual_interest_nok: 6012.5,
      },
      dir
    );

    expect(rec.account.cash).toBeCloseTo(106_012.5, 2);
    expect(rec.account.last_reconciled_date).toBe('2026-12-31');
    expect(rec.reconciliation?.expectedAccruedNok).toBeCloseTo(6000, -1);

    // Immediately after reconciling on 2026-12-31, unreconciled accrued interest MUST reset to 0 (no double-counting!)
    const afterMetrics = computeSavingsAccountMetrics(
      rec.account,
      rec.transaction ? [rec.transaction] : [],
      nokFx,
      new Date('2026-12-31T12:00:00Z')
    );
    expect(afterMetrics.accruedInterestUnreconciledNok).toBe(0);
    expect(afterMetrics.paidInterestYtdNok).toBeCloseTo(6012.5, 2);
  });

  it('enforces strict Zod & storage validation (no negative balance, rate 0-20%, unique effective_date, BSU warning)', async () => {
    // 1. Zod rejects invalid rate > 20% or < 0%
    expect(() =>
      savingsEventInputSchema.parse({
        action: 'rate_change',
        effective_date: '2026-06-01',
        rate_pct: 25,
      })
    ).toThrow();

    expect(() =>
      savingsEventInputSchema.parse({
        action: 'rate_change',
        effective_date: '2026-06-01',
        rate_pct: -1,
      })
    ).toThrow();

    // 2. Zod rejects duplicate effective_date in rate_history
    expect(() =>
      accountSchema.parse({
        id: 'bsu',
        name: 'BSU',
        provider: 'Bank',
        type: 'BSU',
        category: 'savings',
        currency: 'NOK',
        cash: 10000,
        rate_history: [
          { effective_date: '2026-01-01', rate_pct: 6.0 },
          { effective_date: '2026-01-01', rate_pct: 6.5 },
        ],
      })
    ).toThrow(/Duplikat/);

    // 3. Zod rejects negative cash on savings account
    expect(() =>
      accountSchema.parse({
        id: 'bsu',
        name: 'BSU',
        provider: 'Bank',
        type: 'BSU',
        category: 'savings',
        currency: 'NOK',
        cash: -500,
      })
    ).toThrow(/negativ saldo/);

    // 4. Storage rejects withdrawal exceeding balance, rejects duplicate rate_change date, and flags BSU > 27,500 kr
    const dir = await makeTempDir();
    await writeAccounts(
      [
        {
          id: 'bsu',
          name: 'BSU',
          provider: 'Bank',
          type: 'BSU',
          category: 'savings',
          currency: 'NOK',
          cash: 10_000,
          interest_rate_pct: 6.0,
          opening_date: '2026-01-01',
          rate_history: [{ effective_date: '2026-01-01', rate_pct: 6.0 }],
        },
      ],
      dir
    );

    await expect(
      applySavingsEvent(
        'bsu',
        { action: 'transaction', type: 'withdrawal', date: '2026-02-01', amount: 25_000 },
        dir
      )
    ).rejects.toBeInstanceOf(ValidationError);

    await expect(
      applySavingsEvent(
        'bsu',
        { action: 'rate_change', effective_date: '2026-01-01', rate_pct: 6.5 },
        dir
      )
    ).rejects.toBeInstanceOf(ConflictError);

    const bsuOverLimit = await applySavingsEvent(
      'bsu',
      { action: 'transaction', type: 'deposit', date: '2026-03-01', amount: 30_000 },
      dir
    );
    expect(bsuOverLimit.bsuYearlyLimitWarning).toBe(true);
    expect(bsuOverLimit.account.cash).toBe(40_000);
  });

  it('auto-books monthly High-Yield & Jan-1 BSU interest idempotently via syncAutomaticSavingsInterest (#25)', async () => {
    const dir = await makeTempDir();

    // 1. High-yield savings opened 2026-01-01 with 100,000 NOK @ 4.8%
    await createAccount(
      {
        id: 'hoyrente-auto',
        name: 'Høyrente Auto',
        provider: 'Bulder',
        type: 'SAVINGS',
        category: 'savings',
        currency: 'NOK',
        initial_balance: 100_000,
        opening_date: '2026-01-01',
        interest_rate_pct: 4.8,
      },
      dir
    );

    // 2. BSU opened 2025-01-01 with 100,000 NOK @ 6.0%
    await createAccount(
      {
        id: 'bsu-auto',
        name: 'BSU Auto',
        provider: 'DNB',
        type: 'BSU',
        category: 'savings',
        currency: 'NOK',
        initial_balance: 100_000,
        opening_date: '2025-01-01',
        interest_rate_pct: 6.0,
      },
      dir
    );

    const refDate = new Date('2026-04-10T12:00:00Z');
    const firstSync = await syncAutomaticSavingsInterest(dir, refDate);

    // High-yield: Jan, Feb, Mar completed -> payouts on 2026-02-01, 2026-03-01, 2026-04-01 (3)
    // BSU: 2025 completed -> 1 annual payout on 2026-01-01 (1)
    expect(firstSync.createdCount).toBe(4);

    const txs = await readTransactions(dir);
    const hyInt = txs.filter((t) => t.account_id === 'hoyrente-auto' && t.type === 'interest');
    const bsuInt = txs.filter((t) => t.account_id === 'bsu-auto' && t.type === 'interest');
    expect(hyInt.map((t) => t.date)).toEqual(['2026-02-01', '2026-03-01', '2026-04-01']);
    expect(bsuInt.map((t) => t.date)).toEqual(['2026-01-01']);
    expect(bsuInt[0].price).toBeCloseTo(6000, -1);

    const accs = await readAccounts(dir);
    const hyAcc = accs.find((a) => a.id === 'hoyrente-auto')!;
    const bsuAcc = accs.find((a) => a.id === 'bsu-auto')!;
    expect(hyAcc.cash).toBeGreaterThan(101_100);
    expect(hyAcc.last_reconciled_date).toBe('2026-04-01');
    expect(bsuAcc.cash).toBeCloseTo(106_000, -1);
    expect(bsuAcc.last_reconciled_date).toBe('2026-01-01');

    // Second call on the same reference date MUST be 100% idempotent (0 new rows!)
    const secondSync = await syncAutomaticSavingsInterest(dir, refDate);
    expect(secondSync.createdCount).toBe(0);
    expect((await readTransactions(dir)).length).toBe(txs.length);
  });
});
