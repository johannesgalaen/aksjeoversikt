import { describe, expect, it } from 'vitest';
import {
  computeDividendSnowball,
  computeDividendsPortfolio,
  getDefaultWithholdingTaxPct,
  inferFrequencyFromEvents,
} from '../dividends';
import { parseNordnetCsv } from '../nordnet-csv';
import type {
  Account,
  CompanyConfig,
  CompanyDividendsConfig,
  FxRatesResult,
  MarketQuote,
  PortfolioHolding,
  Transaction,
  ValuationConfig,
} from '../types';

const fxRates: FxRatesResult = {
  base: 'NOK',
  rates: { NOK: 1, USD: 11.0, SEK: 1.02, DKK: 1.57, CAD: 7.8 },
  updatedAt: '2026-12-26T10:00:00Z',
  source: 'live',
  isStale: false,
};

describe('dividends engine', () => {
  it('applies automatic country-default withholding tax rates (NO 0%, US/SE/CA 15%, DK 27%)', () => {
    expect(getDefaultWithholdingTaxPct('Norge', 'NOK', 'EQNR.OL')).toBe(0);
    expect(getDefaultWithholdingTaxPct('USA', 'USD', 'MSFT')).toBe(15);
    expect(getDefaultWithholdingTaxPct('Sverige', 'SEK', 'EVO.ST')).toBe(15);
    expect(getDefaultWithholdingTaxPct('Canada', 'CAD', 'CSU.TO')).toBe(15);
    expect(getDefaultWithholdingTaxPct('Danmark', 'DKK', 'NOVO-B.CO')).toBe(27);
    expect(getDefaultWithholdingTaxPct('Tyskland', 'EUR', 'SAP.DE')).toBe(15);
  });

  it('computes Gross vs Net, separates extraordinary payouts from projected income, calculates YoC, CAGR, payout ratio & detects changes', () => {
    const companies: CompanyConfig[] = [
      {
        ticker: 'EQNR.OL',
        name: 'Equinor ASA',
        exchange: 'OSE',
        currency: 'NOK',
        sector: 'Energi',
        country: 'Norge',
        status: 'portfolio',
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
        tags: [],
      },
    ];

    const holdings: PortfolioHolding[] = [
      {
        ticker: 'EQNR.OL',
        name: 'Equinor ASA',
        exchange: 'OSE',
        currency: 'NOK',
        sector: 'Energi',
        country: 'Norge',
        status: 'portfolio',
        asset_type: 'equity',
        shares: 100,
        gavLocal: 200,
        gavNok: 200,
        currentPrice: 250,
        fxRateToNok: 1,
        dailyChangeLocal: 0,
        dailyChangePct: 0,
        dailyChangeNok: 0,
        dailyPriceEffectNok: 0,
        dailyFxEffectNok: 0,
        marketValueLocal: 25_000,
        marketValueNok: 25_000,
        costBasisLocal: 20_000,
        costBasisNok: 20_000,
        unrealizedGainLocal: 5_000,
        unrealizedGainNok: 5_000,
        unrealizedPriceGainNok: 5_000,
        unrealizedFxGainNok: 0,
        unrealizedLocalGainPct: 25,
        unrealizedFxGainPct: 0,
        unrealizedGainPct: 25,
        realizedGainNok: 0,
        dividendsNok: 0,
        weightPct: 50,
        weightOfInvestmentPortfolioPct: 50,
        targetWeightPct: 50,
        weightDiffPct: 0,
        conviction: 'Høy',
        isEvaluated: true,
        weightedCagrPct: 12,
        marginOfSafetyPct: 20,
        triggerStatus: 'in_range',
        activeModel: 'driver',
        buyBelow: null,
        sellAbove: null,
        nextEarningsDate: null,
        unreviewedQuartersCount: 0,
        positionsByAccount: [],
        quoteSource: 'live',
        isStale: false,
      },
      {
        ticker: 'MSFT',
        name: 'Microsoft Corp.',
        exchange: 'NASDAQ',
        currency: 'USD',
        sector: 'Teknologi',
        country: 'USA',
        status: 'portfolio',
        asset_type: 'equity',
        shares: 10,
        gavLocal: 400,
        gavNok: 4400,
        currentPrice: 500,
        fxRateToNok: 11,
        dailyChangeLocal: 0,
        dailyChangePct: 0,
        dailyChangeNok: 0,
        dailyPriceEffectNok: 0,
        dailyFxEffectNok: 0,
        marketValueLocal: 5_000,
        marketValueNok: 55_000,
        costBasisLocal: 4_000,
        costBasisNok: 44_000,
        unrealizedGainLocal: 1_000,
        unrealizedGainNok: 11_000,
        unrealizedPriceGainNok: 11_000,
        unrealizedFxGainNok: 0,
        unrealizedLocalGainPct: 25,
        unrealizedFxGainPct: 0,
        unrealizedGainPct: 25,
        realizedGainNok: 0,
        dividendsNok: 0,
        weightPct: 50,
        weightOfInvestmentPortfolioPct: 50,
        targetWeightPct: 50,
        weightDiffPct: 0,
        conviction: 'Høy',
        isEvaluated: true,
        weightedCagrPct: 12,
        marginOfSafetyPct: 0,
        triggerStatus: 'in_range',
        activeModel: 'driver',
        buyBelow: null,
        sellAbove: null,
        nextEarningsDate: null,
        unreviewedQuartersCount: 0,
        positionsByAccount: [],
        quoteSource: 'live',
        isStale: false,
      },
    ];

    const dividendsConfigs: Record<string, CompanyDividendsConfig | null> = {
      'EQNR.OL': {
        ticker: 'EQNR.OL',
        currency: 'NOK',
        frequency: 'annual',
        events_override: [
          { ex_date: '2023-05-10', pay_date: '2023-05-24', amount_per_share: 10.0, is_extraordinary: false },
          { ex_date: '2024-05-10', pay_date: '2024-05-24', amount_per_share: 12.0, is_extraordinary: false },
          { ex_date: '2025-05-10', pay_date: '2025-05-24', amount_per_share: 14.0, is_extraordinary: false },
          { ex_date: '2026-05-10', pay_date: '2026-05-24', amount_per_share: 15.0, is_extraordinary: false },
          { ex_date: '2026-05-10', pay_date: '2026-05-24', amount_per_share: 20.0, is_extraordinary: true, note: 'Engangsbonus' },
        ],
      },
      MSFT: {
        ticker: 'MSFT',
        currency: 'USD',
        frequency: 'quarterly',
        frequency_source: 'manual',
        events_override: [
          { ex_date: '2026-02-19', pay_date: '2026-03-12', amount_per_share: 1.0, is_extraordinary: false },
          { ex_date: '2026-05-21', pay_date: '2026-06-12', amount_per_share: 0.8, is_extraordinary: false },
        ],
      },
    };

    const valuations: Record<string, ValuationConfig | null> = {
      'EQNR.OL': {
        ticker: 'EQNR.OL',
        currency: 'NOK',
        active_model: 'driver',
        horizon_years: 4,
        current_price_override: 250,
        buy_below: null,
        sell_above: null,
        baseline: { revenue_per_share: 400, eps: 30, fcf_per_share: 50, net_debt_per_share: 0, shares_millions: 1000 },
        probabilities: { bear: 25, base: 50, bull: 25 },
        driver_model: {
          metric: 'eps',
          multiple_label: 'P/E',
          scenarios: {
            bear: { metric_cagr_pct: 0, buyback_pct: 0, dividend_yield_pct: 0, exit_multiple: 10 },
            base: { metric_cagr_pct: 5, buyback_pct: 0, dividend_yield_pct: 0, exit_multiple: 12 },
            bull: { metric_cagr_pct: 10, buyback_pct: 0, dividend_yield_pct: 0, exit_multiple: 15 },
          },
        },
        dcf_model: { fcf_per_share: 50, growth_years_1_5_pct: 2, discount_rate_pct: 10, terminal_growth_pct: 2, net_debt_per_share: 0 },
        target_price_model: { dividend_yield_pct: 0, scenarios: { bear: 200, base: 300, bull: 400 } },
      },
      MSFT: null,
    };

    const transactions: Transaction[] = [
      {
        id: 'tx1',
        date: '2025-01-01',
        account_id: 'nordnet-ask',
        ticker: 'EQNR.OL',
        type: 'opening_balance',
        shares: 100,
        price: 200,
        currency: 'NOK',
        fx_rate: 1,
        fee: 0,
        note: '',
      },
      {
        id: 'tx2',
        date: '2026-05-24',
        account_id: 'nordnet-ask',
        ticker: 'EQNR.OL',
        type: 'dividend',
        shares: 100,
        price: 15.0,
        currency: 'NOK',
        fx_rate: 1,
        fee: 0,
        note: 'Ordinært',
      },
    ];

    const quotes: Record<string, MarketQuote> = {
      'EQNR.OL': { ticker: 'EQNR.OL', price: 250, previousClose: 250, dailyChange: 0, dailyChangePct: 0, currency: 'NOK', updatedAt: '2026-12-26', source: 'live', isStale: false },
      MSFT: { ticker: 'MSFT', price: 500, previousClose: 500, dailyChange: 0, dailyChangePct: 0, currency: 'USD', updatedAt: '2026-12-26', source: 'live', isStale: false },
    };

    const res = computeDividendsPortfolio({
      dataSource: { isDemo: true, source: 'demo', label: 'Demo-data' },
      companies,
      holdings,
      transactions,
      valuations,
      quarters: {},
      dividendsConfigs,
      marketHistories: {},
      quotes,
      fxRates,
      referenceDate: new Date('2026-12-26T12:00:00Z'),
    });

    const eqnr = res.stocks.find((s) => s.ticker === 'EQNR.OL')!;
    const msft = res.stocks.find((s) => s.ticker === 'MSFT')!;

    // EQNR ordinary annual DPS = 15.00 (20.00 extraordinary MUST NOT inflate projected annual income!)
    expect(eqnr.annualOrdinaryDps).toBe(15);
    expect(eqnr.annualExtraordinaryDps).toBe(20);
    expect(eqnr.projectedAnnualGrossNok).toBe(1500);
    expect(eqnr.projectedAnnualNetNok).toBe(1500); // 0% NO WHT
    expect(eqnr.yieldOnCostNetPct).toBeCloseTo(7.5, 2); // 15 / 200
    expect(eqnr.currentYieldNetPct).toBeCloseTo(6.0, 2); // 15 / 250
    expect(eqnr.payoutRatioEpsPct).toBeCloseTo(50.0, 1); // 15 / 30
    expect(eqnr.payoutRatioFcfPct).toBeCloseTo(30.0, 1); // 15 / 50
    expect(eqnr.dividendCagr3yPct).toBeCloseTo((Math.pow(15 / 10, 1 / 3) - 1) * 100, 1);

    // MSFT quarterly 0.80 -> annual 3.20 USD * 10 shares * 11 NOK = 352 gross, 15% US WHT -> 299.20 net
    expect(msft.withholdingTaxPct).toBe(15);
    expect(msft.projectedAnnualGrossNok).toBeCloseTo(352, 2);
    expect(msft.projectedAnnualNetNok).toBeCloseTo(299.2, 2);

    // Change detection: EQNR increase (+7.1%) + extraordinary, MSFT cut (-20%)
    const changeTypes = res.recentChanges.map((c) => `${c.ticker}:${c.changeType}`);
    expect(changeTypes).toContain('EQNR.OL:increase');
    expect(changeTypes).toContain('EQNR.OL:extraordinary');
    expect(changeTypes).toContain('MSFT:cut');
  });

  it('computes 10-year Dividend Snowball with DRIP compounding strictly above non-DRIP', () => {
    const snowball = computeDividendSnowball({
      baseAnnualNetNok: 20_000,
      baseAnnualGrossNok: 22_000,
      annualGrowthPct: 6,
      dripEnabled: true,
      portfolioYieldPct: 5,
      years: 10,
      startYear: 2026,
    });

    expect(snowball.points).toHaveLength(11); // year 0..10
    expect(snowball.points[0].annualNetWithoutDripNok).toBe(20_000);
    expect(snowball.points[10].annualNetWithoutDripNok).toBeCloseTo(20_000 * Math.pow(1.06, 10), 0);
    expect(snowball.points[10].annualNetWithDripNok).toBeGreaterThan(
      snowball.points[10].annualNetWithoutDripNok
    );
    expect(snowball.dripBonusFinalYearNetNok).toBeGreaterThan(10_000);
  });

  it('deduplicates 1-click confirmed dividend against subsequent Nordnet CSV import', () => {
    const accounts: Account[] = [
      {
        id: 'nordnet-ask',
        name: 'Nordnet ASK',
        provider: 'Nordnet',
        type: 'ASK',
        category: 'investment',
        currency: 'NOK',
        cash: 10_000,
      },
    ];
    const companies: CompanyConfig[] = [
      {
        ticker: 'EQNR.OL',
        name: 'Equinor ASA',
        exchange: 'OSE',
        currency: 'NOK',
        sector: 'Energi',
        country: 'Norge',
        status: 'portfolio',
        newsweb_issuer: 'EQNR',
        tags: [],
      },
    ];
    const confirmedTx: Transaction = {
      id: 'existing',
      date: '2026-11-26',
      account_id: 'nordnet-ask',
      ticker: 'EQNR.OL',
      type: 'dividend',
      shares: 250,
      price: 3.9,
      currency: 'NOK',
      fx_rate: 1,
      fee: 0,
      note: 'Bekreftet utbytte',
    };

    const nordnetCsv = [
      'Handelsdag;Portefølje;Transaksjonstype;Verdipapir;ISIN;Antall;Kurs;Avgifter;Beløp;Valuta;Vekslingskurs;Transaksjonstekst',
      '2026-11-26;Aksjesparekonto (ASK);UTBYTTE;EQNR;NO0010096985;250;3,90;0;975,00;NOK;1,0000;Utbytte EQNR',
    ].join('\n');

    const preview = parseNordnetCsv(nordnetCsv, {
      accounts,
      companies,
      existingTransactions: [confirmedTx],
    });

    expect(preview.duplicates).toHaveLength(1);
    expect(preview.newRows).toHaveLength(0);
  });

  it('auto-records past-due dividends (#16), computes NOK YoC against gavNok (#8), and formats 1-line byCompany labels', () => {
    const companies: CompanyConfig[] = [
      {
        ticker: 'ACME',
        name: 'Acme Industrial Corp.',
        exchange: 'NYSE',
        currency: 'USD',
        sector: 'Industri',
        country: 'USA',
        status: 'portfolio',
        asset_type: 'equity',
        tags: [],
      },
    ];

    // Purchased at 100 USD when FX was 9.50 NOK/USD -> gavNok = 950 NOK.
    // Current FX is 11.00 NOK/USD, annual ordinary DPS is 4.00 USD (= 44.00 NOK gross, 37.40 NOK net after 15% US WHT).
    // NOK YoC Net = 37.40 / 950 = 3.9368% (NOT 3.40% local!).
    const holdings: PortfolioHolding[] = [
      {
        ticker: 'ACME',
        name: 'Acme Industrial Corp.',
        exchange: 'NYSE',
        currency: 'USD',
        sector: 'Industri',
        country: 'USA',
        status: 'portfolio',
        asset_type: 'equity',
        shares: 20,
        gavLocal: 100,
        gavNok: 950,
        currentPrice: 120,
        fxRateToNok: 11,
        dailyChangeLocal: 0,
        dailyChangePct: 0,
        dailyChangeNok: 0,
        dailyPriceEffectNok: 0,
        dailyFxEffectNok: 0,
        marketValueLocal: 2400,
        marketValueNok: 26_400,
        costBasisLocal: 2000,
        costBasisNok: 19_000,
        unrealizedGainLocal: 400,
        unrealizedGainNok: 7400,
        unrealizedPriceGainNok: 4400,
        unrealizedFxGainNok: 3000,
        unrealizedLocalGainPct: 20,
        unrealizedFxGainPct: 15.79,
        unrealizedGainPct: 38.95,
        realizedGainNok: 0,
        dividendsNok: 0,
        weightPct: 100,
        weightOfInvestmentPortfolioPct: 100,
        targetWeightPct: 0,
        weightDiffPct: 0,
        conviction: 'Middels',
        isEvaluated: false,
        weightedCagrPct: null,
        marginOfSafetyPct: null,
        triggerStatus: 'in_range',
        activeModel: 'driver',
        buyBelow: null,
        sellAbove: null,
        nextEarningsDate: null,
        unreviewedQuartersCount: 0,
        positionsByAccount: [],
        quoteSource: 'live',
        isStale: false,
      },
    ];

    // No dividend transactions in transactions.csv yet — only opening balance before ex-date
    const transactions: Transaction[] = [
      {
        id: 'op-1',
        date: '2025-12-01',
        account_id: 'nordnet-af',
        ticker: 'ACME',
        type: 'opening_balance',
        shares: 20,
        price: 100,
        currency: 'USD',
        fx_rate: 9.5,
        fee: 0,
        note: '',
      },
    ];

    const dividendsConfigs: Record<string, CompanyDividendsConfig | null> = {
      ACME: {
        ticker: 'ACME',
        currency: 'USD',
        frequency: 'quarterly',
        frequency_source: 'manual',
        events_override: [
          // Past-due in 2026 -> MUST be auto-recorded as received!
          { ex_date: '2026-03-01', pay_date: '2026-03-15', amount_per_share: 1.0, is_extraordinary: false },
          // Future in 2026 -> remains upcoming!
          { ex_date: '2026-09-01', pay_date: '2026-09-15', amount_per_share: 1.0, is_extraordinary: false },
        ],
      },
    };

    const quotes: Record<string, MarketQuote> = {
      ACME: {
        ticker: 'ACME',
        price: 120,
        previousClose: 120,
        dailyChange: 0,
        dailyChangePct: 0,
        currency: 'USD',
        updatedAt: '2026-06-01',
        source: 'live',
        isStale: false,
      },
    };

    const res = computeDividendsPortfolio({
      dataSource: { isDemo: true, source: 'demo', label: 'Demo-data' },
      companies,
      holdings,
      transactions,
      valuations: {},
      quarters: {},
      dividendsConfigs,
      marketHistories: {},
      quotes,
      fxRates,
      referenceDate: new Date('2026-06-01T12:00:00Z'),
    });

    // 1. NOK YoC uses gavNok (950) vs annualOrdinaryDps * fx (4 * 11 = 44 gross, 37.4 net)
    const acme = res.stocks[0];
    expect(acme.yieldOnCostGrossPct).toBeCloseTo((44 / 950) * 100, 1);
    expect(acme.yieldOnCostNetPct).toBeCloseTo((37.4 / 950) * 100, 1);

    // 2. #16: ZERO events in awaiting_confirmation; March payout auto-recorded as received
    expect(res.calendar.some((e) => e.status === 'awaiting_confirmation')).toBe(false);
    const marchEvent = res.calendar.find((e) => e.payDate === '2026-03-15');
    expect(marchEvent).toBeDefined();
    expect(marchEvent?.status).toBe('received');
    expect(marchEvent?.confirmed).toBe(true);
    expect(marchEvent?.canConfirm).toBe(false);
    expect(marchEvent?.autoRecorded).toBe(true);

    // Counted in receivedYtd & monthlySeries.received, NOT expected
    const expectedMarchNetNok = 20 * 1.0 * 11 * 0.85; // 187.0 NOK
    expect(res.summary.receivedYtdNetNok).toBeCloseTo(expectedMarchNetNok, 2);
    const marchBucket = res.monthlySeries.find((m) => m.month === '2026-03');
    expect(marchBucket?.receivedNetNok).toBeCloseTo(expectedMarchNetNok, 2);
    expect(marchBucket?.expectedNetNok).toBe(0);

    // Future September payout remains upcoming
    const septEvent = res.calendar.find((e) => e.payDate === '2026-09-15');
    expect(septEvent?.status).toBe('upcoming');
    expect(septEvent?.autoRecorded).toBe(false);

    // 3. Clean 1-line byCompany label (strips "Corp.") + fullLabel preserved
    expect(res.distribution.byCompany[0].label).toBe('ACME · Acme Industrial');
    expect(res.distribution.byCompany[0].fullLabel).toBe('ACME · Acme Industrial Corp.');
  });

  it('builds rolling next-12-months monthlyRolling12Series for a December portfolio & computes yieldSpread* (#22)', () => {
    const companies: CompanyConfig[] = [
      {
        ticker: 'ALPHA',
        name: 'Alpha Quarterly Corp.',
        exchange: 'NYSE',
        currency: 'USD',
        sector: 'Industri',
        country: 'USA',
        status: 'portfolio',
        asset_type: 'equity',
        tags: [],
      },
      {
        ticker: 'NORD.OL',
        name: 'Nordic Annual ASA',
        exchange: 'OSE',
        currency: 'NOK',
        sector: 'Energi',
        country: 'Norge',
        status: 'portfolio',
        asset_type: 'equity',
        tags: [],
      },
    ];

    const holdings: PortfolioHolding[] = [
      {
        ticker: 'ALPHA',
        name: 'Alpha Quarterly Corp.',
        exchange: 'NYSE',
        currency: 'USD',
        sector: 'Industri',
        country: 'USA',
        status: 'portfolio',
        asset_type: 'equity',
        shares: 40,
        gavLocal: 50,
        gavNok: 500, // purchased at FX 10.0
        currentPrice: 80, // rose 60% -> YoC > Current Yield!
        fxRateToNok: 11,
        dailyChangeLocal: 0,
        dailyChangePct: 0,
        dailyChangeNok: 0,
        dailyPriceEffectNok: 0,
        dailyFxEffectNok: 0,
        marketValueLocal: 3200,
        marketValueNok: 35_200,
        costBasisLocal: 2000,
        costBasisNok: 20_000,
        unrealizedGainLocal: 1200,
        unrealizedGainNok: 15_200,
        unrealizedPriceGainNok: 13_200,
        unrealizedFxGainNok: 2000,
        unrealizedLocalGainPct: 60,
        unrealizedFxGainPct: 10,
        unrealizedGainPct: 76,
        realizedGainNok: 0,
        dividendsNok: 0,
        weightPct: 50,
        weightOfInvestmentPortfolioPct: 50,
        targetWeightPct: 0,
        weightDiffPct: 0,
        conviction: 'Høy',
        isEvaluated: false,
        weightedCagrPct: null,
        marginOfSafetyPct: null,
        triggerStatus: 'in_range',
        activeModel: 'driver',
        buyBelow: null,
        sellAbove: null,
        nextEarningsDate: null,
        unreviewedQuartersCount: 0,
        positionsByAccount: [],
        quoteSource: 'live',
        isStale: false,
      },
      {
        ticker: 'NORD.OL',
        name: 'Nordic Annual ASA',
        exchange: 'OSE',
        currency: 'NOK',
        sector: 'Energi',
        country: 'Norge',
        status: 'portfolio',
        asset_type: 'equity',
        shares: 100,
        gavLocal: 100,
        gavNok: 100,
        currentPrice: 125,
        fxRateToNok: 1,
        dailyChangeLocal: 0,
        dailyChangePct: 0,
        dailyChangeNok: 0,
        dailyPriceEffectNok: 0,
        dailyFxEffectNok: 0,
        marketValueLocal: 12_500,
        marketValueNok: 12_500,
        costBasisLocal: 10_000,
        costBasisNok: 10_000,
        unrealizedGainLocal: 2500,
        unrealizedGainNok: 2500,
        unrealizedPriceGainNok: 2500,
        unrealizedFxGainNok: 0,
        unrealizedLocalGainPct: 25,
        unrealizedFxGainPct: 0,
        unrealizedGainPct: 25,
        realizedGainNok: 0,
        dividendsNok: 0,
        weightPct: 50,
        weightOfInvestmentPortfolioPct: 50,
        targetWeightPct: 0,
        weightDiffPct: 0,
        conviction: 'Høy',
        isEvaluated: false,
        weightedCagrPct: null,
        marginOfSafetyPct: null,
        triggerStatus: 'in_range',
        activeModel: 'driver',
        buyBelow: null,
        sellAbove: null,
        nextEarningsDate: null,
        unreviewedQuartersCount: 0,
        positionsByAccount: [],
        quoteSource: 'live',
        isStale: false,
      },
    ];

    // Brand-new December portfolio imported on 2026-12-26 (zero 2026 received dividends!)
    const transactions: Transaction[] = [
      {
        id: 'dec-1',
        date: '2026-12-26',
        account_id: 'nordnet-af',
        ticker: 'ALPHA',
        type: 'opening_balance',
        shares: 40,
        price: 50,
        currency: 'USD',
        fx_rate: 10,
        fee: 0,
        note: '',
      },
      {
        id: 'dec-2',
        date: '2026-12-26',
        account_id: 'nordnet-ask',
        ticker: 'NORD.OL',
        type: 'opening_balance',
        shares: 100,
        price: 100,
        currency: 'NOK',
        fx_rate: 1,
        fee: 0,
        note: '',
      },
    ];

    const dividendsConfigs: Record<string, CompanyDividendsConfig | null> = {
      ALPHA: {
        ticker: 'ALPHA',
        currency: 'USD',
        frequency: 'quarterly',
        events_override: [
          { ex_date: '2026-03-01', pay_date: '2026-03-15', amount_per_share: 1.0, is_extraordinary: false },
          { ex_date: '2026-06-01', pay_date: '2026-06-15', amount_per_share: 1.0, is_extraordinary: false },
          { ex_date: '2026-09-01', pay_date: '2026-09-15', amount_per_share: 1.0, is_extraordinary: false },
          { ex_date: '2026-12-01', pay_date: '2026-12-15', amount_per_share: 1.0, is_extraordinary: false },
        ],
      },
      'NORD.OL': {
        ticker: 'NORD.OL',
        currency: 'NOK',
        frequency: 'annual',
        events_override: [
          { ex_date: '2026-05-05', pay_date: '2026-05-19', amount_per_share: 8.0, is_extraordinary: false },
        ],
      },
    };

    const quotes: Record<string, MarketQuote> = {
      ALPHA: { ticker: 'ALPHA', price: 80, previousClose: 80, dailyChange: 0, dailyChangePct: 0, currency: 'USD', updatedAt: '2026-12-26', source: 'live', isStale: false },
      'NORD.OL': { ticker: 'NORD.OL', price: 125, previousClose: 125, dailyChange: 0, dailyChangePct: 0, currency: 'NOK', updatedAt: '2026-12-26', source: 'live', isStale: false },
    };

    const res = computeDividendsPortfolio({
      dataSource: { isDemo: false, source: 'data', label: 'Min portefølje' },
      companies,
      holdings,
      transactions,
      valuations: {},
      quarters: {},
      dividendsConfigs,
      marketHistories: {},
      quotes,
      fxRates,
      referenceDate: new Date('2026-12-26T12:00:00Z'),
    });

    // 1. Exactly 12 consecutive rolling months from 2026-12 .. 2027-11
    expect(res.monthlyRolling12Series).toHaveLength(12);
    expect(res.monthlyRolling12Series[0].month).toBe('2026-12');
    expect(res.monthlyRolling12Series[11].month).toBe('2027-11');

    // 2. Sum of rolling 12 months matches projectedAnnualNetNok & projectedAnnualGrossNok!
    const rollingNetSum = res.monthlyRolling12Series.reduce(
      (acc, m) => acc + m.receivedNetNok + m.expectedNetNok,
      0
    );
    const rollingGrossSum = res.monthlyRolling12Series.reduce(
      (acc, m) => acc + m.receivedGrossNok + m.expectedGrossNok,
      0
    );
    expect(rollingNetSum).toBeCloseTo(res.summary.projectedAnnualNetNok, 1);
    expect(rollingGrossSum).toBeCloseTo(res.summary.projectedAnnualGrossNok, 1);

    // Check exact expected payout months: NORD.OL in 2027-05, ALPHA in 2026-12/2027-03/2027-06/2027-09
    const may27 = res.monthlyRolling12Series.find((m) => m.month === '2027-05')!;
    expect(may27.expectedNetNok).toBeCloseTo(800, 2);
    const mar27 = res.monthlyRolling12Series.find((m) => m.month === '2027-03')!;
    expect(mar27.expectedNetNok).toBeCloseTo(40 * 1.0 * 11 * 0.85, 2);

    // 3. Yield spread (YoC - Current Yield) on both summary and individual stocks
    expect(res.summary.yieldSpreadNetPct).toBeCloseTo(
      res.summary.portfolioYieldOnCostNetPct - res.summary.portfolioCurrentYieldNetPct,
      2
    );
    expect(res.summary.yieldSpreadGrossPct).toBeCloseTo(
      res.summary.portfolioYieldOnCostGrossPct - res.summary.portfolioCurrentYieldGrossPct,
      2
    );
    expect(res.summary.yieldSpreadNetPct).toBeGreaterThan(0);

    const alpha = res.stocks.find((s) => s.ticker === 'ALPHA')!;
    expect(alpha.yieldSpreadNetPct).toBeCloseTo(
      alpha.yieldOnCostNetPct! - alpha.currentYieldNetPct!,
      2
    );
    expect(alpha.yieldSpreadGrossPct).toBeCloseTo(
      alpha.yieldOnCostGrossPct! - alpha.currentYieldGrossPct!,
      2
    );
  });

  it('defaults UK (.L / GBP) withholding tax to 0% and compares semi-annual dividend changes YoY (no false cuts)', () => {
    expect(getDefaultWithholdingTaxPct('Storbritannia', 'GBP', 'BATS.L')).toBe(0);
    expect(getDefaultWithholdingTaxPct('United Kingdom', 'GBP', 'ULVR.L')).toBe(0);

    const companies: CompanyConfig[] = [
      {
        ticker: 'SEMI.OL',
        name: 'Semi Annual ASA',
        exchange: 'OSE',
        currency: 'NOK',
        sector: 'Teknologi',
        country: 'Norge',
        status: 'portfolio',
        asset_type: 'equity',
        tags: [],
      },
    ];
    const dividendsConfigs: Record<string, CompanyDividendsConfig | null> = {
      'SEMI.OL': {
        ticker: 'SEMI.OL',
        currency: 'NOK',
        frequency: 'semi_annual',
        events_override: [
          // 2025: 0.65 interim + 2.80 final
          { ex_date: '2025-05-05', amount_per_share: 2.8, is_extraordinary: false },
          { ex_date: '2025-11-05', amount_per_share: 0.65, is_extraordinary: false },
          // 2026: 0.70 interim (+7.7% YoY vs 0.65!) + 3.00 final (+7.1% YoY vs 2.80!)
          { ex_date: '2026-05-05', amount_per_share: 3.0, is_extraordinary: false },
          { ex_date: '2026-11-05', amount_per_share: 0.7, is_extraordinary: false },
        ],
      },
    };
    const res = computeDividendsPortfolio({
      dataSource: { isDemo: true, source: 'demo', label: 'Demo-data' },
      companies,
      holdings: [],
      transactions: [],
      valuations: {},
      quarters: {},
      dividendsConfigs,
      marketHistories: {},
      quotes: {},
      fxRates,
      referenceDate: new Date('2026-12-26T12:00:00Z'),
    });

    const semiChange = res.recentChanges.find((c) => c.ticker === 'SEMI.OL');
    expect(semiChange).toBeDefined();
    expect(semiChange?.changeType).toBe('increase');
    expect(semiChange?.previousDps).toBe(0.65);
    expect(semiChange?.newDps).toBe(0.7);
  });

  it('infers semi_annual via calendar-year median, computes uneven seasonal DPS (3.00+0.70=3.70), suppresses false cuts, marks isDeclared, and computes savingsInterestBonus (#24/#25)', () => {
    // Bouvet-like uneven semi-annual payer over 3 years, deliberately placing 3 dates within 365 days!
    const bouvEvents = [
      { exDate: '2024-05-20', payDate: '2024-06-03', amount: 3.0, currency: 'NOK', isExtraordinary: false, source: 'market' as const },
      { exDate: '2024-11-18', payDate: '2024-12-02', amount: 0.7, currency: 'NOK', isExtraordinary: false, source: 'market' as const },
      { exDate: '2025-05-15', payDate: '2025-05-29', amount: 3.0, currency: 'NOK', isExtraordinary: false, source: 'market' as const },
      { exDate: '2025-11-14', payDate: '2025-11-28', amount: 0.7, currency: 'NOK', isExtraordinary: false, source: 'market' as const },
      { exDate: '2026-05-10', payDate: '2026-05-24', amount: 3.0, currency: 'NOK', isExtraordinary: false, source: 'market' as const },
      { exDate: '2026-11-09', payDate: '2026-11-23', amount: 0.7, currency: 'NOK', isExtraordinary: false, source: 'market' as const },
    ];

    // 1. Calendar-year median: [2, 2, 2] -> semi_annual (NEVER quarterly!)
    expect(inferFrequencyFromEvents(bouvEvents)).toBe('semi_annual');
    // Even if cut off right after May 2026 (where 2025-05-15, 2025-11-14, 2026-05-10 are 3 dates in 360 days!)
    expect(inferFrequencyFromEvents(bouvEvents.slice(0, 5))).toBe('semi_annual');

    const companies: CompanyConfig[] = [
      {
        ticker: 'BOUV.OL',
        name: 'Bouvet ASA',
        exchange: 'OSE',
        currency: 'NOK',
        sector: 'Teknologi',
        country: 'Norge',
        status: 'portfolio',
        asset_type: 'equity',
        tags: [],
      },
    ];

    const holdings: PortfolioHolding[] = [
      {
        ticker: 'BOUV.OL',
        name: 'Bouvet ASA',
        exchange: 'OSE',
        currency: 'NOK',
        sector: 'Teknologi',
        country: 'Norge',
        status: 'portfolio',
        asset_type: 'equity',
        shares: 100,
        gavLocal: 60,
        gavNok: 60,
        currentPrice: 70,
        fxRateToNok: 1,
        dailyChangeLocal: 0,
        dailyChangePct: 0,
        dailyChangeNok: 0,
        dailyPriceEffectNok: 0,
        dailyFxEffectNok: 0,
        marketValueLocal: 7000,
        marketValueNok: 7000,
        costBasisLocal: 6000,
        costBasisNok: 6000,
        unrealizedGainLocal: 1000,
        unrealizedGainNok: 1000,
        unrealizedPriceGainNok: 1000,
        unrealizedFxGainNok: 0,
        unrealizedLocalGainPct: 16.67,
        unrealizedFxGainPct: 0,
        unrealizedGainPct: 16.67,
        realizedGainNok: 0,
        dividendsNok: 0,
        weightPct: 100,
        weightOfInvestmentPortfolioPct: 100,
        targetWeightPct: 0,
        weightDiffPct: 0,
        conviction: 'Høy',
        isEvaluated: false,
        weightedCagrPct: null,
        marginOfSafetyPct: null,
        triggerStatus: 'in_range',
        activeModel: 'driver',
        buyBelow: null,
        sellAbove: null,
        nextEarningsDate: null,
        unreviewedQuartersCount: 0,
        positionsByAccount: [],
        quoteSource: 'live',
        isStale: false,
      },
    ];

    const accounts: Account[] = [
      {
        id: 'bsu-1',
        name: 'BSU',
        provider: 'Bank',
        type: 'BSU',
        category: 'savings',
        currency: 'NOK',
        cash: 100_000,
        interest_rate_pct: 6.0,
        opening_date: '2026-01-01',
      },
      {
        id: 'hoyrente-1',
        name: 'Høyrente',
        provider: 'Bank',
        type: 'SAVINGS',
        category: 'savings',
        currency: 'NOK',
        cash: 120_000,
        interest_rate_pct: 4.8,
        opening_date: '2026-01-01',
      },
    ];

    const res = computeDividendsPortfolio({
      dataSource: { isDemo: false, source: 'data', label: 'Min portefølje' },
      companies,
      holdings,
      accounts,
      transactions: [
        {
          id: 'b1',
          date: '2026-01-05',
          account_id: 'nordnet-ask',
          ticker: 'BOUV.OL',
          type: 'opening_balance',
          shares: 100,
          price: 60,
          currency: 'NOK',
          fx_rate: 1,
          fee: 0,
          note: '',
        },
      ],
      valuations: {},
      quarters: {},
      dividendsConfigs: { 'BOUV.OL': null },
      marketHistories: {
        'BOUV.OL': {
          ticker: 'BOUV.OL',
          currency: 'NOK',
          forwardAnnualDps: null,
          trailingAnnualDps: null,
          nextExDate: null,
          nextPayDate: null,
          events: bouvEvents,
          source: 'live',
          isStale: false,
        },
      },
      quotes: {
        'BOUV.OL': {
          ticker: 'BOUV.OL',
          price: 70,
          previousClose: 70,
          dailyChange: 0,
          dailyChangePct: 0,
          currency: 'NOK',
          updatedAt: '2026-12-26',
          source: 'live',
          isStale: false,
        },
      },
      fxRates,
      referenceDate: new Date('2026-12-26T12:00:00Z'),
    });

    const bouv = res.stocks[0];
    expect(bouv.frequency).toBe('semi_annual');
    // Uneven seasonal sum: 3.00 + 0.70 = 3.70 (NEVER 0.70 * 2 = 1.40!)
    expect(bouv.annualOrdinaryDps).toBeCloseTo(3.7, 2);
    expect(bouv.projectedAnnualNetNok).toBeCloseTo(370, 2);
    // ZERO false dividend cut alerts!
    expect(res.recentChanges.filter((c) => c.changeType === 'cut')).toHaveLength(0);

    // Seasonal rolling 12m amounts: May = 300 NOK, Nov = 70 NOK!
    const may27 = res.monthlyRolling12Series.find((m) => m.month === '2027-05')!;
    const nov27 = res.monthlyRolling12Series.find((m) => m.month === '2027-11')!;
    expect(may27.expectedNetNok).toBeCloseTo(300, 2);
    expect(nov27.expectedNetNok).toBeCloseTo(70, 2);

    // isDeclared: received 2026 events are true; estimated 2027 events are false!
    const receivedEv = res.calendar.find((e) => e.exDate === '2026-05-10');
    const estimatedEv = res.calendar.find((e) => e.exDate === '2027-05-10');
    expect(receivedEv?.isDeclared).toBe(true);
    expect(estimatedEv?.isDeclared).toBe(false);

    // #25 savingsInterestBonus: BSU 6,000 in Jan ('2027-01'), high-yield monthly in every month
    expect(res.savingsInterestBonus).toBeDefined();
    expect(res.savingsInterestBonus!.bsuAnnualInterestNok).toBeCloseTo(6000, 1);
    expect(res.savingsInterestBonus!.highYieldAnnualInterestNok).toBeCloseTo(5760, 1);
    expect(res.savingsInterestBonus!.monthlyRolling12InterestNok['2027-01']).toBeGreaterThan(6400);
    expect(res.savingsInterestBonus!.monthlyRolling12InterestNok['2027-02']).toBeCloseTo(
      res.savingsInterestBonus!.highYieldMonthlyAverageNok,
      2
    );
  });

  it('excludes past 0-share dividends from calendar and projections when stock was bought later (#24)', () => {
    const companies: CompanyConfig[] = [
      {
        ticker: 'LATE',
        name: 'Late Entry Corp.',
        exchange: 'NYSE',
        currency: 'USD',
        sector: 'Forbruk',
        country: 'USA',
        status: 'portfolio',
        asset_type: 'equity',
        tags: [],
      },
    ];
    const holdings: PortfolioHolding[] = [
      {
        ticker: 'LATE',
        name: 'Late Entry Corp.',
        exchange: 'NYSE',
        currency: 'USD',
        sector: 'Forbruk',
        country: 'USA',
        status: 'portfolio',
        asset_type: 'equity',
        shares: 25,
        gavLocal: 100,
        gavNok: 1100,
        currentPrice: 100,
        fxRateToNok: 11,
        dailyChangeLocal: 0,
        dailyChangePct: 0,
        dailyChangeNok: 0,
        dailyPriceEffectNok: 0,
        dailyFxEffectNok: 0,
        marketValueLocal: 2500,
        marketValueNok: 27_500,
        costBasisLocal: 2500,
        costBasisNok: 27_500,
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
        targetWeightPct: 0,
        weightDiffPct: 0,
        conviction: 'Høy',
        isEvaluated: false,
        weightedCagrPct: null,
        marginOfSafetyPct: null,
        triggerStatus: 'in_range',
        activeModel: 'driver',
        buyBelow: null,
        sellAbove: null,
        nextEarningsDate: null,
        unreviewedQuartersCount: 0,
        positionsByAccount: [],
        quoteSource: 'live',
        isStale: false,
      },
    ];

    const res = computeDividendsPortfolio({
      dataSource: { isDemo: false, source: 'data', label: 'Min portefølje' },
      companies,
      holdings,
      transactions: [
        // Bought on Dec 26, 2026 — held 0 shares on all earlier 2026 ex-dates!
        {
          id: 'late-1',
          date: '2026-12-26',
          account_id: 'nordnet-af',
          ticker: 'LATE',
          type: 'opening_balance',
          shares: 25,
          price: 100,
          currency: 'USD',
          fx_rate: 11,
          fee: 0,
          note: '',
        },
      ],
      valuations: {},
      quarters: {},
      dividendsConfigs: { LATE: null },
      marketHistories: {
        LATE: {
          ticker: 'LATE',
          currency: 'USD',
          forwardAnnualDps: 4.0,
          trailingAnnualDps: 4.0,
          nextExDate: null,
          nextPayDate: null,
          events: [
            { exDate: '2026-02-05', payDate: '2026-02-19', amount: 1.0, currency: 'USD', isExtraordinary: false, source: 'market' },
            { exDate: '2026-05-05', payDate: '2026-05-19', amount: 1.0, currency: 'USD', isExtraordinary: false, source: 'market' },
            { exDate: '2026-08-05', payDate: '2026-08-19', amount: 1.0, currency: 'USD', isExtraordinary: false, source: 'market' },
            { exDate: '2026-11-05', payDate: '2026-11-19', amount: 1.0, currency: 'USD', isExtraordinary: false, source: 'market' },
          ],
          source: 'live',
          isStale: false,
        },
      },
      quotes: {},
      fxRates,
      referenceDate: new Date('2026-12-26T12:00:00Z'),
    });

    // ZERO past 0-share events in calendar or projections!
    expect(res.calendar.some((e) => e.sharesOnExDate <= 0)).toBe(false);
    expect(res.calendar.some((e) => !e.isDeclared && e.exDate < '2026-12-26')).toBe(false);
    const projections = res.calendar.filter((e) => !e.isDeclared);
    expect(projections.length).toBeGreaterThan(0);
    for (const p of projections) {
      expect(p.exDate >= '2026-12-26').toBe(true);
      expect(p.sharesOnExDate).toBe(25);
      expect(p.estimatedNetNok).toBeGreaterThan(0);
    }
  });

  it('overrides legacy hardcoded quarterly default from Yahoo history, detects suspended dividends (EVO.ST), and compares semi-annual changes against same season YoY', () => {
    const companies: CompanyConfig[] = [
      {
        ticker: 'BOUV.OL',
        name: 'Bouvet ASA',
        exchange: 'OSE',
        currency: 'NOK',
        sector: 'Teknologi',
        country: 'Norge',
        status: 'portfolio',
        asset_type: 'equity',
        tags: [],
      },
      {
        ticker: 'EVO.ST',
        name: 'Evolution AB',
        exchange: 'STO',
        currency: 'SEK',
        sector: 'Forbruk',
        country: 'Sverige',
        status: 'portfolio',
        asset_type: 'equity',
        tags: [],
      },
    ];

    const holdings: PortfolioHolding[] = [
      {
        ticker: 'BOUV.OL',
        name: 'Bouvet ASA',
        exchange: 'OSE',
        currency: 'NOK',
        sector: 'Teknologi',
        country: 'Norge',
        status: 'portfolio',
        asset_type: 'equity',
        shares: 100,
        gavLocal: 50,
        gavNok: 50,
        currentPrice: 56,
        fxRateToNok: 1,
        dailyChangeLocal: 0,
        dailyChangePct: 0,
        dailyChangeNok: 0,
        dailyPriceEffectNok: 0,
        dailyFxEffectNok: 0,
        marketValueLocal: 5600,
        marketValueNok: 5600,
        costBasisLocal: 5000,
        costBasisNok: 5000,
        unrealizedGainLocal: 600,
        unrealizedGainNok: 600,
        unrealizedPriceGainNok: 600,
        unrealizedFxGainNok: 0,
        unrealizedLocalGainPct: 12,
        unrealizedFxGainPct: 0,
        unrealizedGainPct: 12,
        realizedGainNok: 0,
        dividendsNok: 0,
        weightPct: 50,
        weightOfInvestmentPortfolioPct: 50,
        targetWeightPct: 0,
        weightDiffPct: 0,
        conviction: 'Høy',
        isEvaluated: false,
        weightedCagrPct: null,
        marginOfSafetyPct: null,
        triggerStatus: 'in_range',
        activeModel: 'driver',
        buyBelow: null,
        sellAbove: null,
        nextEarningsDate: null,
        unreviewedQuartersCount: 0,
        positionsByAccount: [],
        quoteSource: 'live',
        isStale: false,
      },
      {
        ticker: 'EVO.ST',
        name: 'Evolution AB',
        exchange: 'STO',
        currency: 'SEK',
        sector: 'Forbruk',
        country: 'Sverige',
        status: 'portfolio',
        asset_type: 'equity',
        shares: 10,
        gavLocal: 750,
        gavNok: 750,
        currentPrice: 900,
        fxRateToNok: 1,
        dailyChangeLocal: 0,
        dailyChangePct: 0,
        dailyChangeNok: 0,
        dailyPriceEffectNok: 0,
        dailyFxEffectNok: 0,
        marketValueLocal: 9000,
        marketValueNok: 9000,
        costBasisLocal: 7500,
        costBasisNok: 7500,
        unrealizedGainLocal: 1500,
        unrealizedGainNok: 1500,
        unrealizedPriceGainNok: 1500,
        unrealizedFxGainNok: 0,
        unrealizedLocalGainPct: 20,
        unrealizedFxGainPct: 0,
        unrealizedGainPct: 20,
        realizedGainNok: 0,
        dividendsNok: 0,
        weightPct: 50,
        weightOfInvestmentPortfolioPct: 50,
        targetWeightPct: 0,
        weightDiffPct: 0,
        conviction: 'Høy',
        isEvaluated: false,
        weightedCagrPct: null,
        marginOfSafetyPct: null,
        triggerStatus: 'in_range',
        activeModel: 'driver',
        buyBelow: null,
        sellAbove: null,
        nextEarningsDate: null,
        unreviewedQuartersCount: 0,
        positionsByAccount: [],
        quoteSource: 'live',
        isStale: false,
      },
    ];

    const res = computeDividendsPortfolio({
      dataSource: { isDemo: false, source: 'data', label: 'Min portefølje' },
      companies,
      holdings,
      transactions: [
        {
          id: 'b-op',
          date: '2026-12-26',
          account_id: 'nordnet-ask',
          ticker: 'BOUV.OL',
          type: 'opening_balance',
          shares: 100,
          price: 50,
          currency: 'NOK',
          fx_rate: 1,
          fee: 0,
          note: '',
        },
        {
          id: 'e-op',
          date: '2026-12-26',
          account_id: 'nordnet-ask',
          ticker: 'EVO.ST',
          type: 'opening_balance',
          shares: 10,
          price: 750,
          currency: 'SEK',
          fx_rate: 1,
          fee: 0,
          note: '',
        },
      ],
      valuations: {},
      quarters: {},
      dividendsConfigs: {
        // Legacy default 'quarterly' WITHOUT frequency_source: 'manual' — MUST be overridden by Yahoo history!
        'BOUV.OL': { ticker: 'BOUV.OL', currency: 'NOK', frequency: 'quarterly' },
        'EVO.ST': { ticker: 'EVO.ST', currency: 'SEK', frequency: 'quarterly' },
      },
      marketHistories: {
        'BOUV.OL': {
          ticker: 'BOUV.OL',
          currency: 'NOK',
          forwardAnnualDps: 3.0,
          trailingAnnualDps: 3.0,
          nextExDate: '2026-11-06',
          nextPayDate: null,
          events: [
            { exDate: '2024-05-23', amount: 2.6, currency: 'NOK', isExtraordinary: false, source: 'market' },
            { exDate: '2024-11-14', amount: 1.0, currency: 'NOK', isExtraordinary: false, source: 'market' },
            { exDate: '2025-05-08', amount: 3.0, currency: 'NOK', isExtraordinary: false, source: 'market' },
            { exDate: '2025-11-13', amount: 0.7, currency: 'NOK', isExtraordinary: false, source: 'market' },
            { exDate: '2026-05-15', amount: 3.0, currency: 'NOK', isExtraordinary: false, source: 'market' },
            // Autumn installment increased from 0.70 -> 0.85 (+21.4% vs same half-year last year!)
            { exDate: '2026-11-06', amount: 0.85, currency: 'NOK', isExtraordinary: false, source: 'market' },
          ],
          source: 'live',
          isStale: false,
        },
        'EVO.ST': {
          ticker: 'EVO.ST',
          currency: 'SEK',
          forwardAnnualDps: null,
          trailingAnnualDps: 0,
          nextExDate: '2025-05-12',
          nextPayDate: null,
          events: [
            { exDate: '2022-04-11', amount: 15.95, currency: 'SEK', isExtraordinary: false, source: 'market' },
            { exDate: '2023-04-05', amount: 22.46, currency: 'SEK', isExtraordinary: false, source: 'market' },
            { exDate: '2024-04-29', amount: 29.77, currency: 'SEK', isExtraordinary: false, source: 'market' },
            { exDate: '2025-05-12', amount: 31.45, currency: 'SEK', isExtraordinary: false, source: 'market' },
          ],
          source: 'live',
          isStale: false,
        },
      },
      quotes: {},
      fxRates,
      referenceDate: new Date('2026-12-26T12:00:00Z'),
    });

    const bouv = res.stocks.find((s) => s.ticker === 'BOUV.OL')!;
    expect(bouv.frequency).toBe('semi_annual');
    expect(bouv.annualOrdinaryDps).toBeCloseTo(3.85, 2); // 3.00 + 0.85 (NOT 7.55!)
    expect(bouv.projectedAnnualNetNok).toBeCloseTo(385, 2);

    // Uneven semi-annual change MUST compare against same half-year last year (0.70 -> 0.85 = +21.4%)
    const bouvChange = res.recentChanges.find((c) => c.ticker === 'BOUV.OL');
    expect(bouvChange).toBeDefined();
    expect(bouvChange?.changeType).toBe('increase');
    expect(bouvChange?.previousDps).toBe(0.7);
    expect(bouvChange?.newDps).toBe(0.85);
    expect(bouvChange?.summary).toContain('mot tilsvarende halvår i fjor');

    // Suspended dividend (EVO.ST): 0 projected annual DPS and 0 calendar projections!
    const evo = res.stocks.find((s) => s.ticker === 'EVO.ST')!;
    expect(evo.frequency).toBe('annual');
    expect(evo.annualOrdinaryDps).toBe(0);
    expect(evo.projectedAnnualNetNok).toBe(0);
    expect(res.calendar.filter((e) => e.ticker === 'EVO.ST')).toHaveLength(0);
  });

  it('handles v1.5 truth fixes: HEM.ST regime shift, BOUV.OL/NOVO-B.CO seasonal nextExDate, EVO.ST/ADBE null nextExDate, ±3d override dedup & #27 portfolio status', () => {
    const mkHolding = (
      ticker: string,
      name: string,
      currency: string,
      price: number,
      fxRate: number
    ): PortfolioHolding => ({
      ticker,
      name,
      exchange: 'TEST',
      currency,
      sector: 'Test',
      country: currency === 'NOK' ? 'Norge' : currency === 'DKK' ? 'Danmark' : currency === 'SEK' ? 'Sverige' : 'USA',
      status: 'portfolio',
      asset_type: 'equity',
      shares: 10,
      gavLocal: price,
      gavNok: price * fxRate,
      currentPrice: price,
      fxRateToNok: fxRate,
      dailyChangeLocal: 0,
      dailyChangePct: 0,
      dailyChangeNok: 0,
      dailyPriceEffectNok: 0,
      dailyFxEffectNok: 0,
      marketValueLocal: 10 * price,
      marketValueNok: 10 * price * fxRate,
      costBasisLocal: 10 * price,
      costBasisNok: 10 * price * fxRate,
      unrealizedGainLocal: 0,
      unrealizedGainNok: 0,
      unrealizedPriceGainNok: 0,
      unrealizedFxGainNok: 0,
      unrealizedLocalGainPct: 0,
      unrealizedFxGainPct: 0,
      unrealizedGainPct: 0,
      realizedGainNok: 0,
      dividendsNok: 0,
      weightPct: 15,
      weightOfInvestmentPortfolioPct: 15,
      targetWeightPct: 0,
      weightDiffPct: 0,
      conviction: 'Høy',
      isEvaluated: false,
      weightedCagrPct: null,
      marginOfSafetyPct: null,
      triggerStatus: 'in_range',
      activeModel: 'driver',
      buyBelow: null,
      sellAbove: null,
      nextEarningsDate: null,
      unreviewedQuartersCount: 0,
      positionsByAccount: [],
      quoteSource: 'live',
      isStale: false,
    });

    const companies: CompanyConfig[] = [
      { ticker: 'HEM.ST', name: 'Hemnet Group AB', exchange: 'STO', currency: 'SEK', sector: 'Teknologi', country: 'Sverige', status: 'portfolio', asset_type: 'equity', tags: [] },
      { ticker: 'BOUV.OL', name: 'Bouvet ASA', exchange: 'OSE', currency: 'NOK', sector: 'Teknologi', country: 'Norge', status: 'portfolio', asset_type: 'equity', tags: [] },
      { ticker: 'NOVO-B.CO', name: 'Novo Nordisk A/S', exchange: 'CPH', currency: 'DKK', sector: 'Helse', country: 'Danmark', status: 'portfolio', asset_type: 'equity', tags: [] },
      { ticker: 'EVO.ST', name: 'Evolution AB', exchange: 'STO', currency: 'SEK', sector: 'Teknologi', country: 'Sverige', status: 'portfolio', asset_type: 'equity', tags: [] },
      { ticker: 'ADBE', name: 'Adobe Inc.', exchange: 'NASDAQ', currency: 'USD', sector: 'Teknologi', country: 'USA', status: 'portfolio', asset_type: 'equity', tags: [] },
      // Deliberately stale status: 'watchlist' even though shares > 0 (#27 invariant)
      { ticker: 'MO', name: 'Altria Group Inc.', exchange: 'NYSE', currency: 'USD', sector: 'Dagligvare', country: 'USA', status: 'watchlist', asset_type: 'equity', tags: [] },
    ];

    const holdings: PortfolioHolding[] = [
      mkHolding('HEM.ST', 'Hemnet Group AB', 'SEK', 48.5, 1.02),
      mkHolding('BOUV.OL', 'Bouvet ASA', 'NOK', 56.0, 1),
      mkHolding('NOVO-B.CO', 'Novo Nordisk A/S', 'DKK', 274.0, 1.57),
      mkHolding('EVO.ST', 'Evolution AB', 'SEK', 909.6, 1.02),
      mkHolding('ADBE', 'Adobe Inc.', 'USD', 209.3, 11),
      mkHolding('MO', 'Altria Group Inc.', 'USD', 77.42, 11),
    ];

    const res = computeDividendsPortfolio({
      dataSource: { isDemo: false, source: 'data', label: 'Test' },
      companies,
      holdings,
      transactions: [],
      valuations: {},
      quarters: {},
      dividendsConfigs: {
        // Test ±3d override dedup on BOUV.OL (override 2026-05-14 vs market 2026-05-15 -> must NOT double count!)
        'BOUV.OL': {
          ticker: 'BOUV.OL',
          currency: 'NOK',
          frequency: null,
          frequency_source: 'auto',
          events_override: [
            { ex_date: '2026-05-14', pay_date: '2026-05-26', amount_per_share: 3.0, is_extraordinary: false },
          ],
        },
      },
      marketHistories: {
        'HEM.ST': {
          ticker: 'HEM.ST',
          currency: 'SEK',
          forwardAnnualDps: 1.9,
          trailingAnnualDps: 1.9,
          nextExDate: '2026-11-12',
          nextPayDate: null,
          events: [
            { exDate: '2022-05-02', amount: 0.55, currency: 'SEK', source: 'market' },
            { exDate: '2023-04-28', amount: 1.0, currency: 'SEK', source: 'market' },
            { exDate: '2024-04-26', amount: 1.2, currency: 'SEK', source: 'market' },
            { exDate: '2025-05-07', amount: 1.7, currency: 'SEK', source: 'market' },
            { exDate: '2026-05-11', amount: 0.95, currency: 'SEK', source: 'market' },
            { exDate: '2026-11-12', amount: 0.95, currency: 'SEK', source: 'market' },
          ],
          source: 'live',
          isStale: false,
        },
        'BOUV.OL': {
          ticker: 'BOUV.OL',
          currency: 'NOK',
          forwardAnnualDps: 3.0,
          trailingAnnualDps: 3.0,
          nextExDate: '2026-11-06',
          nextPayDate: null,
          events: [
            { exDate: '2025-05-08', amount: 3.0, currency: 'NOK', source: 'market' },
            { exDate: '2025-11-13', amount: 0.7, currency: 'NOK', source: 'market' },
            { exDate: '2026-05-15', amount: 3.0, currency: 'NOK', source: 'market' },
            { exDate: '2026-11-06', amount: 0.7, currency: 'NOK', source: 'market' },
          ],
          source: 'live',
          isStale: false,
        },
        'NOVO-B.CO': {
          ticker: 'NOVO-B.CO',
          currency: 'DKK',
          forwardAnnualDps: 11.7,
          trailingAnnualDps: 11.7,
          nextExDate: '2026-08-14',
          nextPayDate: null,
          events: [
            { exDate: '2025-03-28', amount: 7.9, currency: 'DKK', source: 'market' },
            { exDate: '2025-08-15', amount: 3.75, currency: 'DKK', source: 'market' },
            { exDate: '2026-03-27', amount: 7.95, currency: 'DKK', source: 'market' },
            { exDate: '2026-08-14', amount: 3.75, currency: 'DKK', source: 'market' },
          ],
          source: 'live',
          isStale: false,
        },
        'EVO.ST': {
          ticker: 'EVO.ST',
          currency: 'SEK',
          forwardAnnualDps: null,
          trailingAnnualDps: 0,
          nextExDate: '2025-05-12',
          nextPayDate: null,
          events: [
            { exDate: '2024-04-29', amount: 29.77, currency: 'SEK', source: 'market' },
            { exDate: '2025-05-12', amount: 31.45, currency: 'SEK', source: 'market' },
          ],
          source: 'live',
          isStale: false,
        },
        ADBE: {
          ticker: 'ADBE',
          currency: 'USD',
          forwardAnnualDps: null,
          trailingAnnualDps: 0,
          nextExDate: '2005-03-24',
          nextPayDate: null,
          events: [],
          source: 'live',
          isStale: false,
        },
        MO: {
          ticker: 'MO',
          currency: 'USD',
          forwardAnnualDps: 4.44,
          trailingAnnualDps: 4.29,
          nextExDate: '2026-12-28',
          nextPayDate: '2027-01-11',
          events: [
            { exDate: '2025-12-26', amount: 1.06, currency: 'USD', source: 'market' },
            { exDate: '2026-03-25', amount: 1.06, currency: 'USD', source: 'market' },
            { exDate: '2026-06-15', amount: 1.06, currency: 'USD', source: 'market' },
            { exDate: '2026-09-15', amount: 1.11, currency: 'USD', source: 'market' },
          ],
          source: 'live',
          isStale: false,
        },
      },
      quotes: {},
      fxRates,
      referenceDate: new Date('2026-12-27T12:00:00Z'),
    });

    const byTicker = new Map(res.stocks.map((s) => [s.ticker, s]));

    // 1. HEM.ST regime shift (annual -> semi_annual in 2026): 1.90 SEK (NOT 0.95!)
    const hem = byTicker.get('HEM.ST')!;
    expect(hem.frequency).toBe('semi_annual');
    expect(hem.annualOrdinaryDps).toBeCloseTo(1.9, 2);
    expect(hem.nextExDate).toBe('2027-05-11');
    expect(hem.nextDps).toBeCloseTo(0.95, 2);
    expect(hem.nextIsEstimated).toBe(true);

    // 2. BOUV.OL: 3.70 NOK (override ±3d deduped), future estimated nextExDate = 2027-05-14 with exact seasonal 3.00 NOK (NOT 1.85!)
    const bouv = byTicker.get('BOUV.OL')!;
    expect(bouv.frequency).toBe('semi_annual');
    expect(bouv.annualOrdinaryDps).toBeCloseTo(3.7, 2);
    expect(bouv.nextExDate).toBe('2027-05-14');
    expect(bouv.nextDps).toBeCloseTo(3.0, 2);
    expect(bouv.nextIsEstimated).toBe(true);

    // 3. NOVO-B.CO: 11.70 DKK, future estimated nextExDate = 2027-03-27 with exact seasonal 7.95 DKK!
    const novo = byTicker.get('NOVO-B.CO')!;
    expect(novo.frequency).toBe('semi_annual');
    expect(novo.annualOrdinaryDps).toBeCloseTo(11.7, 2);
    expect(novo.nextExDate).toBe('2027-03-27');
    expect(novo.nextDps).toBeCloseTo(7.95, 2);
    expect(novo.nextIsEstimated).toBe(true);

    // 4. EVO.ST (suspended) & ADBE (non-payer): 0 DPS & null nextExDate (NEVER 2025-05-12 or 2005-03-24!)
    const evo = byTicker.get('EVO.ST')!;
    expect(evo.annualOrdinaryDps).toBe(0);
    expect(evo.nextExDate).toBeNull();
    expect(evo.nextPayDate).toBeNull();
    expect(evo.nextDps).toBeNull();
    expect(evo.nextIsEstimated).toBe(false);

    const adbe = byTicker.get('ADBE')!;
    expect(adbe.annualOrdinaryDps).toBe(0);
    expect(adbe.nextExDate).toBeNull();
    expect(adbe.nextDps).toBeNull();
    expect(adbe.nextIsEstimated).toBe(false);

    // 5. MO: future declared nextExDate = 2026-12-28 (nextIsEstimated: false) AND status normalized to 'portfolio' (#27)!
    const mo = byTicker.get('MO')!;
    expect(mo.status).toBe('portfolio');
    expect(mo.nextExDate).toBe('2026-12-28');
    expect(mo.nextPayDate).toBe('2027-01-11');
    expect(mo.nextIsEstimated).toBe(false);

    // Universal invariant: ZERO stocks ever have a past nextExDate < todayIso
    for (const s of res.stocks) {
      if (s.nextExDate !== null) {
        expect(s.nextExDate >= '2026-12-27').toBe(true);
      }
    }
  });
});
