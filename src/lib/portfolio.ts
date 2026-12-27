import { computeSavingsAccountMetrics, computeSavingsDailySeries } from './savings';
import { computeCompanyValuation } from './valuation';
import type {
  Account,
  AccountHoldingPosition,
  AccountSummary,
  AssetType,
  ChartTradeMarker,
  CompanyConfig,
  CompanyQuartersFile,
  ExposureSlice,
  FollowUpItem,
  FxHistoryResult,
  FxRatesResult,
  HistoryRange,
  MarketQuote,
  PortfolioHolding,
  PortfolioPerformancePoint,
  PortfolioPerformanceResult,
  PortfolioSummaryTotals,
  PriceHistoryResult,
  SavingsAccountMetrics,
  SavingsPortfolioSummary,
  ThesisDocument,
  Transaction,
  ValuationComputation,
  ValuationConfig,
  ValuationHistoryEntry,
  WatchlistItem,
} from './types';

function roundTo(value: number, decimals: number): number {
  const factor = Math.pow(10, decimals);
  return Math.round(value * factor) / factor;
}

export interface PortfolioComputationInput {
  accounts: Account[];
  transactions: Transaction[];
  companies: CompanyConfig[];
  theses: Record<string, ThesisDocument | null>;
  valuations: Record<string, ValuationConfig | null>;
  valuationHistories?: Record<string, ValuationHistoryEntry[]>;
  quarters: Record<string, CompanyQuartersFile | null>;
  quotes: Record<string, MarketQuote>;
  fxRates: FxRatesResult;
  referenceDate?: Date;
}

interface TickerLedger {
  ticker: string;
  currency: string;
  shares: number;
  costBasisLocal: number;
  costBasisNok: number;
  realizedGainLocal: number;
  realizedGainNok: number;
  dividendsLocal: number;
  dividendsNok: number;
  sharesByAccount: Map<string, number>;
}

/**
 * Computes per-ticker ledger (shares, GAV in local & NOK, realized gain, dividends)
 * strictly from transactions.csv chronologically.
 * Note: `fee` is denominated in base currency (NOK), matching Nordnet Norway accounts.
 */
export function computeTransactionLedgers(
  transactions: Transaction[]
): Record<string, TickerLedger> {
  const sorted = [...transactions].sort((a, b) => a.date.localeCompare(b.date));
  const ledgers = new Map<string, TickerLedger>();

  const getOrCreate = (ticker: string, currency: string): TickerLedger => {
    const existing = ledgers.get(ticker);
    if (existing) return existing;
    const created: TickerLedger = {
      ticker,
      currency,
      shares: 0,
      costBasisLocal: 0,
      costBasisNok: 0,
      realizedGainLocal: 0,
      realizedGainNok: 0,
      dividendsLocal: 0,
      dividendsNok: 0,
      sharesByAccount: new Map<string, number>(),
    };
    ledgers.set(ticker, created);
    return created;
  };

  for (const tx of sorted) {
    if (
      tx.type === 'deposit' ||
      tx.type === 'withdrawal' ||
      tx.type === 'interest' ||
      tx.ticker === 'CASH'
    ) {
      continue;
    }

    const ledger = getOrCreate(tx.ticker, tx.currency);
    const fx = tx.fx_rate > 0 ? tx.fx_rate : 1;
    const feeNok = tx.fee;
    const feeLocal = tx.currency === 'NOK' ? feeNok : feeNok / fx;

    if (tx.type === 'opening_balance' || tx.type === 'buy') {
      const tradeCostLocal = tx.shares * tx.price + feeLocal;
      const tradeCostNok = tx.shares * tx.price * fx + feeNok;
      ledger.shares += tx.shares;
      ledger.costBasisLocal += tradeCostLocal;
      ledger.costBasisNok += tradeCostNok;
      ledger.sharesByAccount.set(
        tx.account_id,
        (ledger.sharesByAccount.get(tx.account_id) ?? 0) + tx.shares
      );
    } else if (tx.type === 'sell') {
      const sharesToSell = Math.min(tx.shares, ledger.shares);
      const gavLocalBefore = ledger.shares > 0 ? ledger.costBasisLocal / ledger.shares : 0;
      const gavNokBefore = ledger.shares > 0 ? ledger.costBasisNok / ledger.shares : 0;

      const soldCostLocal = sharesToSell * gavLocalBefore;
      const soldCostNok = sharesToSell * gavNokBefore;

      const proceedsLocal = tx.shares * tx.price - feeLocal;
      const proceedsNok = tx.shares * tx.price * fx - feeNok;

      ledger.realizedGainLocal += proceedsLocal - soldCostLocal;
      ledger.realizedGainNok += proceedsNok - soldCostNok;

      ledger.shares = Math.max(0, ledger.shares - tx.shares);
      ledger.costBasisLocal = Math.max(0, ledger.costBasisLocal - soldCostLocal);
      ledger.costBasisNok = Math.max(0, ledger.costBasisNok - soldCostNok);

      const prevAccShares = ledger.sharesByAccount.get(tx.account_id) ?? 0;
      const nextAccShares = Math.max(0, prevAccShares - tx.shares);
      if (nextAccShares <= 1e-8) {
        ledger.sharesByAccount.delete(tx.account_id);
      } else {
        ledger.sharesByAccount.set(tx.account_id, nextAccShares);
      }

      if (ledger.shares <= 1e-8) {
        ledger.shares = 0;
        ledger.costBasisLocal = 0;
        ledger.costBasisNok = 0;
      }
    } else if (tx.type === 'dividend') {
      const divLocal = tx.shares * tx.price - feeLocal;
      const divNok = tx.shares * tx.price * fx - feeNok;
      ledger.dividendsLocal += divLocal;
      ledger.dividendsNok += divNok;
    }
  }

  return Object.fromEntries(ledgers.entries());
}

export function extractChartTradeMarkers(
  transactions: Transaction[],
  ticker: string
): ChartTradeMarker[] {
  const upper = ticker.toUpperCase();
  return transactions
    .filter(
      (tx) =>
        tx.ticker.toUpperCase() === upper &&
        (tx.type === 'buy' || tx.type === 'sell' || tx.type === 'opening_balance')
    )
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((tx) => ({
      date: tx.date,
      type: tx.type as 'opening_balance' | 'buy' | 'sell',
      price: tx.price,
      shares: tx.shares,
      currency: tx.currency,
      note: tx.note,
    }));
}

function getFxRate(currency: string, fxRates: FxRatesResult): number {
  const code = currency.toUpperCase();
  if (code === 'NOK') return 1;
  return fxRates.rates[code] ?? 1;
}

function getPrevFxRate(currency: string, fxRates: FxRatesResult): number {
  const code = currency.toUpperCase();
  if (code === 'NOK') return 1;
  return fxRates.previousRates?.[code] ?? fxRates.rates[code] ?? 1;
}

function buildExposureSlices(buckets: Map<string, number>, totalNok: number): ExposureSlice[] {
  return Array.from(buckets.entries())
    .filter(([, value]) => value > 0)
    .map(([label, valueNok]) => ({
      label,
      valueNok: roundTo(valueNok, 2),
      weightPct: totalNok > 0 ? roundTo((valueNok / totalNok) * 100, 2) : 0,
    }))
    .sort((a, b) => b.valueNok - a.valueNok);
}

export function daysBetweenIso(fromIso: string | null | undefined, referenceDate: Date): number | null {
  if (!fromIso) return null;
  const parsed = new Date(fromIso);
  if (Number.isNaN(parsed.getTime())) return null;
  const diffMs = referenceDate.getTime() - parsed.getTime();
  return Math.floor(diffMs / (24 * 60 * 60 * 1000));
}

export interface ComputedPortfolioState {
  summary: PortfolioSummaryTotals;
  savingsSummary: SavingsPortfolioSummary;
  accounts: AccountSummary[];
  holdings: PortfolioHolding[];
  watchlist: WatchlistItem[];
  exposures: {
    sector: ExposureSlice[];
    currency: ExposureSlice[];
    country: ExposureSlice[];
    account: ExposureSlice[];
  };
  followUps: FollowUpItem[];
  valuationsByTicker: Record<string, ValuationComputation | null>;
}

/**
 * Pure portfolio engine.
 * INVARIANTS:
 * 1. Accounts with category === 'savings' (BSU / Høyrentekonto) are included in
 *    `totalWealthWithSavingsNok`, NEVER in `equityValueNok`, equity weights (`weightPct`),
 *    or equity return calculations.
 * 2. Probability-weighted CAGR is computed strictly per company, NEVER aggregated for the portfolio.
 */
export function computePortfolioState(input: PortfolioComputationInput): ComputedPortfolioState {
  const refDate = input.referenceDate ?? new Date();
  const ledgers = computeTransactionLedgers(input.transactions);

  const accountMap = new Map<string, Account>();
  for (const acc of input.accounts) {
    accountMap.set(acc.id, acc);
  }

  const companyMap = new Map<string, CompanyConfig>();
  for (const comp of input.companies) {
    companyMap.set(comp.ticker.toUpperCase(), comp);
  }

  // Evaluate per-company valuations (respecting #10 `is_evaluated` + history)
  const valuationsByTicker: Record<string, ValuationComputation | null> = {};
  for (const comp of input.companies) {
    const valCfg = input.valuations[comp.ticker];
    const quote = input.quotes[comp.ticker];
    const hasHistory = (input.valuationHistories?.[comp.ticker]?.length ?? 0) > 0;
    valuationsByTicker[comp.ticker] = valCfg
      ? computeCompanyValuation(valCfg, quote?.price ?? null, { hasHistory })
      : null;
  }

  // Gather all tickers present in ledgers or companies
  const allTickers = Array.from(
    new Set([...Object.keys(ledgers), ...input.companies.map((c) => c.ticker.toUpperCase())])
  );

  // First pass: compute raw equity holdings & totals
  let equityValueNok = 0;
  let stocksValueNok = 0;
  let indexFundsValueNok = 0;
  let totalCostBasisNok = 0;
  let totalRealizedGainNok = 0;
  let totalDividendsNok = 0;
  let dailyChangeNokTotal = 0;
  let dailyPriceEffectNokTotal = 0;
  let dailyFxEffectNokTotal = 0;
  let previousEquityValueNok = 0;

  const accountEquityMap = new Map<string, number>();
  const accountHoldingsCount = new Map<string, number>();

  interface PreliminaryHolding {
    ticker: string;
    company: CompanyConfig;
    assetType: AssetType;
    ledger: TickerLedger;
    quote: MarketQuote | undefined;
    valuation: ValuationComputation | null;
    thesis: ThesisDocument | null;
    unreviewedQuartersCount: number;
    currentPrice: number | null;
    fxRateToNok: number;
    marketValueLocal: number;
    marketValueNok: number;
    dailyChangeNok: number;
    dailyPriceEffectNok: number;
    dailyFxEffectNok: number;
    positionsByAccount: AccountHoldingPosition[];
  }

  const prelimHoldings: PreliminaryHolding[] = [];

  for (const ticker of allTickers) {
    const ledger = ledgers[ticker];
    if (ledger) {
      totalRealizedGainNok += ledger.realizedGainNok;
      totalDividendsNok += ledger.dividendsNok;
    }

    if (!ledger || ledger.shares <= 0) {
      continue;
    }

    const company: CompanyConfig = companyMap.get(ticker) ?? {
      ticker,
      name: ticker,
      exchange: '',
      currency: ledger.currency,
      sector: 'Annet',
      country: 'Ukjent',
      status: 'portfolio',
      asset_type: 'equity',
      tags: [],
    };
    const assetType: AssetType = company.asset_type ?? 'equity';

    const quote = input.quotes[ticker];
    const valCfg = input.valuations[ticker];
    const valuation = valuationsByTicker[ticker] ?? null;
    const thesis = input.theses[ticker] ?? null;
    const qFile = input.quarters[ticker] ?? null;
    const unreviewedQuartersCount = qFile
      ? qFile.quarters.filter((q) => !q.reviewed).length
      : 0;

    const effectiveCurrency = (company.currency || ledger.currency || 'NOK').toUpperCase();
    const fxRateToNok = getFxRate(effectiveCurrency, input.fxRates);
    const prevFxToNok = getPrevFxRate(effectiveCurrency, input.fxRates);
    const gavLocal = ledger.shares > 0 ? ledger.costBasisLocal / ledger.shares : 0;

    const currentPrice =
      quote?.price !== undefined && quote.price !== null && quote.price > 0
        ? quote.price
        : valCfg?.current_price_override ?? gavLocal;

    const marketValueLocal = ledger.shares * currentPrice;
    const marketValueNok = marketValueLocal * fxRateToNok;

    // #8: Daily change in NOK includes BOTH price change AND FX change vs NOK!
    const prevPrice =
      quote?.previousClose !== undefined && quote.previousClose !== null && quote.previousClose > 0
        ? quote.previousClose
        : quote?.dailyChange !== undefined && quote.dailyChange !== null
          ? currentPrice - quote.dailyChange
          : currentPrice;
    const prevValueNok = ledger.shares * prevPrice * prevFxToNok;
    const dailyChangeNok = marketValueNok - prevValueNok;
    const dailyPriceEffectNok = ledger.shares * (currentPrice - prevPrice) * prevFxToNok;
    const dailyFxEffectNok = marketValueNok - ledger.shares * currentPrice * prevFxToNok;

    previousEquityValueNok += prevValueNok;
    equityValueNok += marketValueNok;
    if (assetType === 'index_fund') {
      indexFundsValueNok += marketValueNok;
    } else {
      stocksValueNok += marketValueNok;
    }
    totalCostBasisNok += ledger.costBasisNok;
    dailyChangeNokTotal += dailyChangeNok;
    dailyPriceEffectNokTotal += dailyPriceEffectNok;
    dailyFxEffectNokTotal += dailyFxEffectNok;

    const positionsByAccount: AccountHoldingPosition[] = [];
    for (const [accId, accShares] of ledger.sharesByAccount.entries()) {
      if (accShares <= 0) continue;
      const acc = accountMap.get(accId);
      const accEquityNok = accShares * currentPrice * fxRateToNok;
      accountEquityMap.set(accId, (accountEquityMap.get(accId) ?? 0) + accEquityNok);
      accountHoldingsCount.set(accId, (accountHoldingsCount.get(accId) ?? 0) + 1);
      positionsByAccount.push({
        accountId: accId,
        accountName: acc?.name ?? accId,
        shares: roundTo(accShares, 6),
      });
    }

    prelimHoldings.push({
      ticker,
      company,
      assetType,
      ledger,
      quote,
      valuation,
      thesis,
      unreviewedQuartersCount,
      currentPrice,
      fxRateToNok,
      marketValueLocal,
      marketValueNok,
      dailyChangeNok,
      dailyPriceEffectNok,
      dailyFxEffectNok,
      positionsByAccount,
    });
  }

  // Compute account summaries — strictly separating investment vs savings (BSU/Høyrente)
  let investmentCashNok = 0;
  let savingsCashNok = 0;
  let bsuCashNok = 0;
  let highYieldSavingsCashNok = 0;
  let accruedInterestUnreconciledTotalNok = 0;
  let accruedInterestYtdTotalNok = 0;
  let paidInterestTotalNok = 0;
  let annualInterestRunRateTotalNok = 0;
  let dailyInterestTotalNok = 0;
  let calculatedSavingsBalanceTotalNok = 0;
  let balanceMismatchTotalNok = 0;
  let latestReconciledDate: string | null = null;
  const savingsMetricsList: Array<{ account: Account; metrics: SavingsAccountMetrics }> = [];

  const accounts: AccountSummary[] = input.accounts.map((acc) => {
    const fx = getFxRate(acc.currency, input.fxRates);
    const cashNok = acc.cash * fx;
    const accEquityNok = accountEquityMap.get(acc.id) ?? 0;

    if (acc.category === 'savings') {
      savingsCashNok += cashNok;
      if (acc.type.toUpperCase() === 'BSU') {
        bsuCashNok += cashNok;
      } else {
        highYieldSavingsCashNok += cashNok;
      }
      const sMetrics = computeSavingsAccountMetrics(
        acc,
        input.transactions,
        input.fxRates,
        refDate
      );
      savingsMetricsList.push({ account: acc, metrics: sMetrics });
      accruedInterestUnreconciledTotalNok += sMetrics.accruedInterestUnreconciledNok;
      accruedInterestYtdTotalNok += sMetrics.accruedInterestYtdNok;
      paidInterestTotalNok += sMetrics.paidInterestTotalNok;
      annualInterestRunRateTotalNok += sMetrics.annualInterestRunRateNok;
      dailyInterestTotalNok += sMetrics.dailyInterestNok;
      calculatedSavingsBalanceTotalNok += sMetrics.calculatedBalanceNok ?? cashNok;
      balanceMismatchTotalNok += sMetrics.balanceMismatchNok;
      if (
        sMetrics.lastReconciledDate &&
        (!latestReconciledDate || sMetrics.lastReconciledDate > latestReconciledDate)
      ) {
        latestReconciledDate = sMetrics.lastReconciledDate;
      }

      return {
        ...acc,
        cashNok: roundTo(cashNok, 2),
        equityValueNok: roundTo(accEquityNok, 2),
        totalValueNok: roundTo(cashNok + accEquityNok, 2),
        holdingsCount: accountHoldingsCount.get(acc.id) ?? 0,
        savingsMetrics: sMetrics,
      };
    }

    investmentCashNok += cashNok;

    return {
      ...acc,
      cashNok: roundTo(cashNok, 2),
      equityValueNok: roundTo(accEquityNok, 2),
      totalValueNok: roundTo(cashNok + accEquityNok, 2),
      holdingsCount: accountHoldingsCount.get(acc.id) ?? 0,
      savingsMetrics: null,
    };
  });

  const totalInvestmentValueNok = equityValueNok + investmentCashNok;
  const totalWealthWithSavingsNok = totalInvestmentValueNok + savingsCashNok;

  // Second pass: finalize holdings with strictly equity-only weights (NEVER includes savings!)
  // + exact unrealized Price vs FX gain decomposition (#8)
  let totalUnrealizedPriceGainNok = 0;

  const holdings: PortfolioHolding[] = prelimHoldings
    .map((item) => {
      const gavLocal = item.ledger.shares > 0 ? item.ledger.costBasisLocal / item.ledger.shares : 0;
      const gavNok = item.ledger.shares > 0 ? item.ledger.costBasisNok / item.ledger.shares : 0;
      const unrealizedGainLocal = item.marketValueLocal - item.ledger.costBasisLocal;
      const unrealizedGainNok = item.marketValueNok - item.ledger.costBasisNok;
      const unrealizedPriceGainNok = unrealizedGainLocal * item.fxRateToNok;
      const unrealizedLocalGainPct =
        item.ledger.costBasisLocal > 0
          ? (unrealizedGainLocal / item.ledger.costBasisLocal) * 100
          : 0;
      const gavFx =
        item.ledger.costBasisLocal > 0
          ? item.ledger.costBasisNok / item.ledger.costBasisLocal
          : item.fxRateToNok;
      const unrealizedFxGainPct = gavFx > 0 ? ((item.fxRateToNok - gavFx) / gavFx) * 100 : 0;
      const unrealizedGainPct =
        item.ledger.costBasisNok > 0 ? (unrealizedGainNok / item.ledger.costBasisNok) * 100 : 0;

      totalUnrealizedPriceGainNok += unrealizedPriceGainNok;

      // STRICT INVARIANT: weightPct divides by equityValueNok (never savings)
      const weightPct = equityValueNok > 0 ? (item.marketValueNok / equityValueNok) * 100 : 0;
      const weightOfInvestmentPortfolioPct =
        totalInvestmentValueNok > 0 ? (item.marketValueNok / totalInvestmentValueNok) * 100 : 0;

      const targetWeightPct = item.thesis?.frontmatter.target_weight_pct ?? 0;
      const weightDiffPct = weightPct - targetWeightPct;

      const roundedGainNok = roundTo(unrealizedGainNok, 2);
      const roundedPriceGainNok = roundTo(unrealizedPriceGainNok, 2);
      const roundedFxGainNok = roundTo(roundedGainNok - roundedPriceGainNok, 2);

      return {
        ticker: item.ticker,
        name: item.company.name,
        exchange: item.company.exchange,
        currency: item.company.currency,
        sector: item.company.sector,
        country: item.company.country,
        status: item.company.status,
        asset_type: item.assetType,
        shares: roundTo(item.ledger.shares, 6),
        gavLocal: roundTo(gavLocal, 4),
        gavNok: roundTo(gavNok, 4),
        currentPrice: item.currentPrice !== null ? roundTo(item.currentPrice, 4) : null,
        fxRateToNok: roundTo(item.fxRateToNok, 4),
        dailyChangeLocal: item.quote?.dailyChange ?? null,
        dailyChangePct: item.quote?.dailyChangePct ?? null,
        dailyChangeNok: roundTo(item.dailyChangeNok, 2),
        dailyPriceEffectNok: roundTo(item.dailyPriceEffectNok, 2),
        dailyFxEffectNok: roundTo(item.dailyFxEffectNok, 2),
        marketValueLocal: roundTo(item.marketValueLocal, 2),
        marketValueNok: roundTo(item.marketValueNok, 2),
        costBasisLocal: roundTo(item.ledger.costBasisLocal, 2),
        costBasisNok: roundTo(item.ledger.costBasisNok, 2),
        unrealizedGainLocal: roundTo(unrealizedGainLocal, 2),
        unrealizedGainNok: roundedGainNok,
        unrealizedPriceGainNok: roundedPriceGainNok,
        unrealizedFxGainNok: roundedFxGainNok,
        unrealizedLocalGainPct: roundTo(unrealizedLocalGainPct, 2),
        unrealizedFxGainPct: roundTo(unrealizedFxGainPct, 2),
        unrealizedGainPct: roundTo(unrealizedGainPct, 2),
        realizedGainNok: roundTo(item.ledger.realizedGainNok, 2),
        dividendsNok: roundTo(item.ledger.dividendsNok, 2),
        weightPct: roundTo(weightPct, 2),
        weightOfInvestmentPortfolioPct: roundTo(weightOfInvestmentPortfolioPct, 2),
        targetWeightPct,
        weightDiffPct: roundTo(weightDiffPct, 2),
        conviction: item.thesis?.frontmatter.conviction ?? 'Middels',
        isEvaluated: item.valuation?.isEvaluated ?? false,
        weightedCagrPct: item.valuation?.weightedCagrPct ?? null,
        marginOfSafetyPct: item.valuation?.marginOfSafetyPct ?? null,
        triggerStatus: item.valuation?.triggerStatus ?? 'in_range',
        activeModel: item.valuation?.activeModel ?? 'driver',
        buyBelow: item.valuation?.buyBelow ?? null,
        sellAbove: item.valuation?.sellAbove ?? null,
        nextEarningsDate: item.company.next_earnings_date ?? null,
        unreviewedQuartersCount: item.unreviewedQuartersCount,
        positionsByAccount: item.positionsByAccount,
        quoteSource: item.quote?.source ?? 'fallback',
        isStale: item.quote?.isStale ?? true,
      };
    })
    .sort((a, b) => b.marketValueNok - a.marketValueNok);

  const ownedTickerSet = new Set(holdings.map((h) => h.ticker.toUpperCase()));

  // #27: Hard invariant — a company with shares > 0 (in holdings) can NEVER appear in watchlist!
  const watchlist: WatchlistItem[] = input.companies
    .filter((comp) => !ownedTickerSet.has(comp.ticker.toUpperCase()))
    .map((comp) => {
      const quote = input.quotes[comp.ticker];
      const thesis = input.theses[comp.ticker];
      const valuation = valuationsByTicker[comp.ticker];
      const qFile = input.quarters[comp.ticker];
      const unreviewedQuartersCount = qFile
        ? qFile.quarters.filter((q) => !q.reviewed).length
        : 0;

      return {
        ticker: comp.ticker,
        name: comp.name,
        exchange: comp.exchange,
        currency: comp.currency,
        sector: comp.sector,
        country: comp.country,
        asset_type: comp.asset_type ?? 'equity',
        currentPrice:
          valuation?.currentPrice !== null && valuation?.currentPrice !== undefined
            ? roundTo(valuation.currentPrice, 2)
            : quote?.price ?? null,
        dailyChangePct: quote?.dailyChangePct ?? null,
        targetWeightPct: thesis?.frontmatter.target_weight_pct ?? 0,
        conviction: thesis?.frontmatter.conviction ?? 'Middels',
        isEvaluated: valuation?.isEvaluated ?? false,
        weightedCagrPct: valuation?.weightedCagrPct ?? null,
        bearCagrPct: valuation?.bearCagrPct ?? null,
        baseCagrPct: valuation?.baseCagrPct ?? null,
        bullCagrPct: valuation?.bullCagrPct ?? null,
        marginOfSafetyPct: valuation?.marginOfSafetyPct ?? null,
        triggerStatus: valuation?.triggerStatus ?? 'in_range',
        activeModel: valuation?.activeModel ?? 'driver',
        buyBelow: valuation?.buyBelow ?? null,
        sellAbove: valuation?.sellAbove ?? null,
        nextEarningsDate: comp.next_earnings_date ?? null,
        unreviewedQuartersCount,
        quoteSource: quote?.source ?? 'fallback',
        isStale: quote?.isStale ?? true,
      };
    })
    .sort((a, b) => (b.weightedCagrPct ?? -999) - (a.weightedCagrPct ?? -999));

  // Equity exposure breakdowns (strictly excludes savings!)
  const sectorBuckets = new Map<string, number>();
  const currencyBuckets = new Map<string, number>();
  const countryBuckets = new Map<string, number>();

  for (const h of holdings) {
    sectorBuckets.set(h.sector || 'Annet', (sectorBuckets.get(h.sector || 'Annet') ?? 0) + h.marketValueNok);
    currencyBuckets.set(h.currency, (currencyBuckets.get(h.currency) ?? 0) + h.marketValueNok);
    countryBuckets.set(h.country || 'Ukjent', (countryBuckets.get(h.country || 'Ukjent') ?? 0) + h.marketValueNok);
  }

  // Investment accounts exposure (excludes savings accounts from equity portfolio exposure)
  const investmentAccountsOnly = accounts.filter((a) => a.category === 'investment');
  const accountExposure: ExposureSlice[] = investmentAccountsOnly
    .filter((a) => a.totalValueNok > 0)
    .map((a) => ({
      label: a.name,
      valueNok: a.totalValueNok,
      weightPct:
        totalInvestmentValueNok > 0
          ? roundTo((a.totalValueNok / totalInvestmentValueNok) * 100, 2)
          : 0,
      category: a.category,
    }))
    .sort((a, b) => b.valueNok - a.valueNok);

  // Totals — strictly equity return (never distorted by BSU/Høyrente)
  const totalUnrealizedGainNok = equityValueNok - totalCostBasisNok;
  const totalUnrealizedGainPct =
    totalCostBasisNok > 0 ? (totalUnrealizedGainNok / totalCostBasisNok) * 100 : 0;
  const totalReturnNok = totalUnrealizedGainNok + totalRealizedGainNok + totalDividendsNok;
  const totalReturnPct = totalCostBasisNok > 0 ? (totalReturnNok / totalCostBasisNok) * 100 : 0;
  const dailyChangePct =
    previousEquityValueNok > 0 ? (dailyChangeNokTotal / previousEquityValueNok) * 100 : 0;

  const roundedTotalUnrealizedNok = roundTo(totalUnrealizedGainNok, 2);
  const roundedTotalPriceGainNok = roundTo(totalUnrealizedPriceGainNok, 2);
  const roundedTotalFxGainNok = roundTo(roundedTotalUnrealizedNok - roundedTotalPriceGainNok, 2);

  const summary: PortfolioSummaryTotals = {
    totalWealthWithSavingsNok: roundTo(totalWealthWithSavingsNok, 2),
    totalInvestmentValueNok: roundTo(totalInvestmentValueNok, 2),
    equityValueNok: roundTo(equityValueNok, 2),
    stocksValueNok: roundTo(stocksValueNok, 2),
    indexFundsValueNok: roundTo(indexFundsValueNok, 2),
    investmentCashNok: roundTo(investmentCashNok, 2),
    savingsCashNok: roundTo(savingsCashNok, 2),
    bsuCashNok: roundTo(bsuCashNok, 2),
    highYieldSavingsCashNok: roundTo(highYieldSavingsCashNok, 2),
    totalCostBasisNok: roundTo(totalCostBasisNok, 2),
    totalUnrealizedGainNok: roundedTotalUnrealizedNok,
    totalUnrealizedPriceGainNok: roundedTotalPriceGainNok,
    totalUnrealizedFxGainNok: roundedTotalFxGainNok,
    totalUnrealizedGainPct: roundTo(totalUnrealizedGainPct, 2),
    totalRealizedGainNok: roundTo(totalRealizedGainNok, 2),
    totalDividendsNok: roundTo(totalDividendsNok, 2),
    totalReturnNok: roundTo(totalReturnNok, 2),
    totalReturnPct: roundTo(totalReturnPct, 2),
    dailyChangeNok: roundTo(dailyChangeNokTotal, 2),
    dailyPriceEffectNok: roundTo(dailyPriceEffectNokTotal, 2),
    dailyFxEffectNok: roundTo(dailyFxEffectNokTotal, 2),
    dailyChangePct: roundTo(dailyChangePct, 2),
    positionsCount: holdings.length,
    watchlistCount: watchlist.length,
  };

  // Combined returns including BSU & savings interest (exposed via savingsSummary; equity summary stays 100% pure!)
  const totalWithSavingsReturnNok =
    totalReturnNok + paidInterestTotalNok + accruedInterestUnreconciledTotalNok;
  const combinedBaseCapitalNok = totalCostBasisNok + Math.max(0, savingsCashNok - paidInterestTotalNok);
  const totalWithSavingsReturnPct =
    combinedBaseCapitalNok > 0 ? (totalWithSavingsReturnNok / combinedBaseCapitalNok) * 100 : 0;
  const totalWithSavingsDailyChangeNok = dailyChangeNokTotal + dailyInterestTotalNok;
  const previousCombinedWealthNok = previousEquityValueNok + investmentCashNok + savingsCashNok;
  const totalWithSavingsDailyChangePct =
    previousCombinedWealthNok > 0
      ? (totalWithSavingsDailyChangeNok / previousCombinedWealthNok) * 100
      : 0;

  const savingsSummary: SavingsPortfolioSummary = {
    totalSavingsBalanceNok: roundTo(savingsCashNok, 2),
    accruedInterestUnreconciledNok: roundTo(accruedInterestUnreconciledTotalNok, 2),
    accruedInterestYtdNok: roundTo(accruedInterestYtdTotalNok, 2),
    paidInterestTotalNok: roundTo(paidInterestTotalNok, 2),
    annualInterestRunRateNok: roundTo(annualInterestRunRateTotalNok, 2),
    dailyInterestNok: roundTo(dailyInterestTotalNok, 2),
    totalWithSavingsReturnNok: roundTo(totalWithSavingsReturnNok, 2),
    totalWithSavingsReturnPct: roundTo(totalWithSavingsReturnPct, 2),
    totalWithSavingsDailyChangeNok: roundTo(totalWithSavingsDailyChangeNok, 2),
    totalWithSavingsDailyChangePct: roundTo(totalWithSavingsDailyChangePct, 2),
    lastReconciledDate: latestReconciledDate,
    calculatedBalanceNok: roundTo(calculatedSavingsBalanceTotalNok, 2),
    balanceMismatchNok: roundTo(balanceMismatchTotalNok, 2),
  };

  const followUps = buildFollowUps({
    companies: input.companies,
    theses: input.theses,
    quarters: input.quarters,
    valuationsByTicker,
    savingsMetricsList,
    referenceDate: refDate,
  });

  return {
    summary,
    savingsSummary,
    accounts,
    holdings,
    watchlist,
    exposures: {
      sector: buildExposureSlices(sectorBuckets, equityValueNok),
      currency: buildExposureSlices(currencyBuckets, equityValueNok),
      country: buildExposureSlices(countryBuckets, equityValueNok),
      account: accountExposure,
    },
    followUps,
    valuationsByTicker,
  };
}

function buildFollowUps(params: {
  companies: CompanyConfig[];
  theses: Record<string, ThesisDocument | null>;
  quarters: Record<string, CompanyQuartersFile | null>;
  valuationsByTicker: Record<string, ValuationComputation | null>;
  savingsMetricsList: Array<{ account: Account; metrics: SavingsAccountMetrics }>;
  referenceDate: Date;
}): FollowUpItem[] {
  const items: FollowUpItem[] = [];

  for (const company of params.companies) {
    // #13: Index funds & ETFs don't require single-stock thesis reviews, valuation triggers, or earnings reviews
    if (company.asset_type === 'index_fund') {
      continue;
    }

    const qFile = params.quarters[company.ticker];
    const thesis = params.theses[company.ticker];
    const val = params.valuationsByTicker[company.ticker];

    // 1. Unreviewed quarterly reports
    if (qFile) {
      const unreviewed = qFile.quarters.filter((q) => !q.reviewed);
      for (const q of unreviewed) {
        items.push({
          id: `unreviewed-${company.ticker}-${q.period}`,
          type: 'unreviewed_quarter',
          severity: 'high',
          ticker: company.ticker,
          companyName: company.name,
          title: `Ulest kvartalsrapport (${q.period})`,
          description: `${company.ticker} ${q.period} publisert ${q.date} er ikke markert som gjennomgått.`,
          href: `/companies/${encodeURIComponent(company.ticker)}?tab=quarters`,
          date: q.date,
        });
      }
    }

    // 2. Valuation triggers (buy_zone, sell_zone, or within 5% of trigger)
    if (val && val.currentPrice !== null) {
      if (val.triggerStatus === 'buy_zone' && val.buyBelow !== null) {
        items.push({
          id: `buy-zone-${company.ticker}`,
          type: 'buy_zone',
          severity: 'high',
          ticker: company.ticker,
          companyName: company.name,
          title: 'I kjøpssone',
          description: `Kurs ${val.currentPrice.toFixed(2)} ${val.currency} er under kjøpstrigger ${val.buyBelow.toFixed(2)} ${val.currency}.`,
          href: `/companies/${encodeURIComponent(company.ticker)}?tab=valuation`,
        });
      } else if (val.triggerStatus === 'sell_zone' && val.sellAbove !== null) {
        items.push({
          id: `sell-zone-${company.ticker}`,
          type: 'sell_zone',
          severity: 'high',
          ticker: company.ticker,
          companyName: company.name,
          title: 'I salgssone',
          description: `Kurs ${val.currentPrice.toFixed(2)} ${val.currency} er over salgstrigger ${val.sellAbove.toFixed(2)} ${val.currency}.`,
          href: `/companies/${encodeURIComponent(company.ticker)}?tab=valuation`,
        });
      } else if (
        val.distanceToBuyPct !== null &&
        val.distanceToBuyPct > 0 &&
        val.distanceToBuyPct <= 5 &&
        val.buyBelow !== null
      ) {
        items.push({
          id: `near-buy-${company.ticker}`,
          type: 'near_trigger',
          severity: 'medium',
          ticker: company.ticker,
          companyName: company.name,
          title: 'Nær kjøpstrigger',
          description: `${val.distanceToBuyPct.toFixed(1)} % over kjøpstrigger (${val.buyBelow.toFixed(2)} ${val.currency}).`,
          href: `/companies/${encodeURIComponent(company.ticker)}?tab=valuation`,
        });
      } else if (
        val.distanceToSellPct !== null &&
        val.distanceToSellPct > 0 &&
        val.distanceToSellPct <= 5 &&
        val.sellAbove !== null
      ) {
        items.push({
          id: `near-sell-${company.ticker}`,
          type: 'near_trigger',
          severity: 'medium',
          ticker: company.ticker,
          companyName: company.name,
          title: 'Nær salgstrigger',
          description: `${val.distanceToSellPct.toFixed(1)} % under salgstrigger (${val.sellAbove.toFixed(2)} ${val.currency}).`,
          href: `/companies/${encodeURIComponent(company.ticker)}?tab=valuation`,
        });
      }
    }

    // 3. Stale thesis (> 150 days since last_updated)
    if (thesis) {
      const daysOld = daysBetweenIso(thesis.frontmatter.last_updated, params.referenceDate);
      if (daysOld !== null && daysOld > 150) {
        items.push({
          id: `stale-thesis-${company.ticker}`,
          type: 'stale_thesis',
          severity: 'medium',
          ticker: company.ticker,
          companyName: company.name,
          title: 'Tese bør gjennomgås',
          description: `Sist oppdatert ${thesis.frontmatter.last_updated} (${daysOld} dager siden).`,
          href: `/companies/${encodeURIComponent(company.ticker)}?tab=thesis`,
          date: thesis.frontmatter.last_updated,
        });
      }
    }

    // 4. Upcoming earnings within 45 days
    if (company.next_earnings_date) {
      const earningsDate = new Date(company.next_earnings_date);
      if (!Number.isNaN(earningsDate.getTime())) {
        const daysUntil = Math.ceil(
          (earningsDate.getTime() - params.referenceDate.getTime()) / (24 * 60 * 60 * 1000)
        );
        if (daysUntil >= 0 && daysUntil <= 45) {
          items.push({
            id: `earnings-${company.ticker}-${company.next_earnings_date}`,
            type: 'upcoming_earnings',
            severity: 'low',
            ticker: company.ticker,
            companyName: company.name,
            title: `Kommende rapport om ${daysUntil} dager`,
            description: `Neste planlagte rapportdato: ${company.next_earnings_date}.`,
            href: `/companies/${encodeURIComponent(company.ticker)}?tab=quarters`,
            date: company.next_earnings_date,
          });
        }
      }
    }
  }

  // 5. Savings account health checks
  for (const { account, metrics } of params.savingsMetricsList) {
    for (const issue of metrics.healthIssues) {
      items.push({
        id: `savings-${account.id}-${issue.type}`,
        type: 'savings_health',
        severity: issue.severity,
        ticker: account.type.toUpperCase(),
        companyName: account.name,
        title:
          issue.type === 'balance_mismatch'
            ? 'Avvik på sparekonto'
            : issue.type === 'bsu_yearly_limit'
              ? 'BSU årsgrense overskredet'
              : issue.type === 'needs_reconciliation'
                ? 'Rente bør avstemmes'
                : 'Sparekonto mangler oppsett',
        description: issue.message,
        href: '/accounts',
      });
    }
  }

  const severityOrder: Record<FollowUpItem['severity'], number> = {
    high: 0,
    medium: 1,
    low: 2,
  };
  return items.sort((a, b) => severityOrder[a.severity] - severityOrder[b.severity]);
}

// ============================================================================
// Portfolio Performance Time Series + Benchmarks (OSEBX.OL & ^GSPC) + TWR (#14)
// ============================================================================

function findTrackingStartDate(transactions: Transaction[]): string | null {
  const dates = transactions
    .filter(
      (tx) =>
        tx.type === 'opening_balance' ||
        tx.type === 'buy' ||
        tx.type === 'sell' ||
        tx.type === 'deposit' ||
        tx.type === 'withdrawal'
    )
    .map((tx) => tx.date)
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
    .sort((a, b) => a.localeCompare(b));
  return dates[0] ?? null;
}

function getRangeCutoffIso(range: HistoryRange, referenceDate: Date = new Date()): string {
  const d = new Date(referenceDate.getTime());
  switch (range) {
    case '1M':
      d.setMonth(d.getMonth() - 1);
      break;
    case '3M':
      d.setMonth(d.getMonth() - 3);
      break;
    case '6M':
      d.setMonth(d.getMonth() - 6);
      break;
    case 'YTD':
      d.setMonth(0, 1);
      break;
    case '1Y':
      d.setFullYear(d.getFullYear() - 1);
      break;
    case '3Y':
      d.setFullYear(d.getFullYear() - 3);
      break;
    case '5Y':
      d.setFullYear(d.getFullYear() - 5);
      break;
    case 'MAX':
      return '1990-01-01';
  }
  return d.toISOString().slice(0, 10);
}

function buildFxLookupByDate(
  fxHistories: Record<string, FxHistoryResult> | undefined
): Map<string, Map<string, number>> {
  const result = new Map<string, Map<string, number>>();
  if (!fxHistories) return result;
  for (const [currency, hist] of Object.entries(fxHistories)) {
    const code = currency.toUpperCase();
    const map = new Map<string, number>();
    for (const pt of hist.points) {
      map.set(pt.date, pt.rate);
    }
    result.set(code, map);
  }
  return result;
}

/**
 * Mode: `backtest` — values TODAY's current holdings retroactively over `range`
 * (using historical prices × historical FX when available) + savings TWR.
 */
export function buildPortfolioPerformanceSeries(params: {
  holdings: PortfolioHolding[];
  range: HistoryRange;
  holdingHistories: Record<string, PriceHistoryResult>;
  osebxHistory: PriceHistoryResult | null;
  sp500History: PriceHistoryResult | null;
  savingsAccounts?: Account[];
  transactions?: Transaction[];
  fxRates?: FxRatesResult;
  fxHistories?: Record<string, FxHistoryResult>;
  investmentCashNok?: number;
}): PortfolioPerformanceResult {
  const {
    holdings,
    range,
    holdingHistories,
    osebxHistory,
    sp500History,
    savingsAccounts = [],
    transactions = [],
    fxRates,
    fxHistories,
    investmentCashNok = 0,
  } = params;

  const trackingStartDate = findTrackingStartDate(transactions);

  if (holdings.length === 0) {
    return {
      mode: 'backtest',
      trackingStartDate,
      hasSufficientHistory: false,
      range,
      points: [],
      startDate: null,
      endDate: null,
      totalReturnPct: null,
      cagrPct: null,
      totalPortfolioReturnPct: null,
      totalPortfolioCagrPct: null,
      osebxReturnPct: null,
      sp500ReturnPct: null,
      isFallback: true,
    };
  }

  // Collect union of all trading dates from holdings & benchmarks
  const dateSet = new Set<string>();
  const priceLookup = new Map<string, Map<string, number>>();

  let anyFallback = false;
  for (const h of holdings) {
    const hist = holdingHistories[h.ticker];
    if (!hist || hist.points.length === 0) {
      anyFallback = true;
      continue;
    }
    if (hist.source === 'fallback' || hist.source === 'unavailable') {
      anyFallback = true;
    }
    const map = new Map<string, number>();
    for (const pt of hist.points) {
      dateSet.add(pt.date);
      map.set(pt.date, pt.close);
    }
    priceLookup.set(h.ticker, map);
  }

  const osebxMap = new Map<string, number>();
  if (osebxHistory) {
    if (osebxHistory.source === 'fallback' || osebxHistory.source === 'unavailable') {
      anyFallback = true;
    }
    for (const pt of osebxHistory.points) {
      osebxMap.set(pt.date, pt.close);
    }
  }

  const sp500Map = new Map<string, number>();
  if (sp500History) {
    if (sp500History.source === 'fallback' || sp500History.source === 'unavailable') {
      anyFallback = true;
    }
    for (const pt of sp500History.points) {
      sp500Map.set(pt.date, pt.close);
    }
  }

  const sortedDates = Array.from(dateSet).sort((a, b) => a.localeCompare(b));
  if (sortedDates.length < 2) {
    return {
      mode: 'backtest',
      trackingStartDate,
      hasSufficientHistory: false,
      range,
      points: [],
      startDate: sortedDates[0] ?? null,
      endDate: sortedDates[0] ?? null,
      totalReturnPct: null,
      cagrPct: null,
      totalPortfolioReturnPct: null,
      totalPortfolioCagrPct: null,
      osebxReturnPct: null,
      sp500ReturnPct: null,
      isFallback: true,
    };
  }

  // Daily savings replay (balance + daily accrued interest + external deposit/withdrawal cash flows)
  const effectiveFx: FxRatesResult = fxRates ?? {
    base: 'NOK',
    rates: { NOK: 1 },
    updatedAt: new Date().toISOString(),
    source: 'fallback',
    isStale: false,
  };
  const savingsDailyMap = computeSavingsDailySeries({
    savingsAccounts,
    transactions,
    dates: sortedDates,
    fxRates: effectiveFx,
  });

  const fxLookupByCur = buildFxLookupByDate(fxHistories);
  const lastFx = new Map<string, number>();
  for (const h of holdings) {
    const cur = h.currency.toUpperCase();
    if (cur === 'NOK') {
      lastFx.set('NOK', 1);
    } else if (!lastFx.has(cur)) {
      const fxHist = fxHistories?.[cur];
      lastFx.set(cur, fxHist?.points[0]?.rate ?? h.fxRateToNok);
    }
  }

  // Forward-fill last known price per holding and benchmark
  const lastPrice = new Map<string, number>();
  for (const h of holdings) {
    const hist = holdingHistories[h.ticker];
    const initial = hist?.points[0]?.close ?? h.currentPrice ?? h.gavLocal;
    lastPrice.set(h.ticker, initial);
  }

  let lastOsebx = osebxHistory?.points[0]?.close ?? null;
  let lastSp500 = sp500History?.points[0]?.close ?? null;

  const rawPoints: Array<{
    date: string;
    equityValueNok: number;
    totalPortfolioValueNok: number;
    externalCashFlowNok: number;
    osebx: number | null;
    sp500: number | null;
  }> = [];

  for (const date of sortedDates) {
    for (const [cur, fxMap] of fxLookupByCur.entries()) {
      const dayFx = fxMap.get(date);
      if (dayFx !== undefined && dayFx > 0) {
        lastFx.set(cur, dayFx);
      }
    }

    let equityVal = 0;
    for (const h of holdings) {
      const pMap = priceLookup.get(h.ticker);
      const dayPrice = pMap?.get(date);
      if (dayPrice !== undefined) {
        lastPrice.set(h.ticker, dayPrice);
      }
      const price = lastPrice.get(h.ticker) ?? h.currentPrice ?? h.gavLocal;
      const fx = h.currency.toUpperCase() === 'NOK' ? 1 : lastFx.get(h.currency.toUpperCase()) ?? h.fxRateToNok;
      equityVal += h.shares * price * fx;
    }

    const savingsSnap = savingsDailyMap.get(date);
    const savingsVal = savingsSnap?.totalSavingsValueNok ?? 0;
    const externalCf = savingsSnap?.externalCashFlowNok ?? 0;

    const dayOsebx = osebxMap.get(date);
    if (dayOsebx !== undefined) lastOsebx = dayOsebx;

    const daySp500 = sp500Map.get(date);
    if (daySp500 !== undefined) lastSp500 = daySp500;

    rawPoints.push({
      date,
      equityValueNok: equityVal,
      totalPortfolioValueNok: equityVal + investmentCashNok + savingsVal,
      externalCashFlowNok: externalCf,
      osebx: lastOsebx,
      sp500: lastSp500,
    });
  }

  const baseEquity = rawPoints[0].equityValueNok;
  const baseOsebx = rawPoints.find((p) => p.osebx !== null)?.osebx ?? null;
  const baseSp500 = rawPoints.find((p) => p.sp500 !== null)?.sp500 ?? null;

  // Chain-link daily Time-Weighted Return (TWR) for Total Portfolio incl. BSU & Savings:
  // r_t = ((V_t - CF_t) - V_{t-1}) / V_{t-1}  ==> deposits/withdrawals NEVER create fake return!
  let twrCumulativeFactor = 1.0;
  let prevTotalVal = rawPoints[0].totalPortfolioValueNok;

  const points: PortfolioPerformancePoint[] = rawPoints.map((p, idx) => {
    if (idx > 0 && prevTotalVal > 0) {
      const adjustedEndVal = p.totalPortfolioValueNok - p.externalCashFlowNok;
      const dailyRet = (adjustedEndVal - prevTotalVal) / prevTotalVal;
      if (Number.isFinite(dailyRet) && dailyRet > -0.99) {
        twrCumulativeFactor *= 1 + dailyRet;
      }
      prevTotalVal = p.totalPortfolioValueNok;
    }

    return {
      date: p.date,
      portfolioValueNok: roundTo(p.equityValueNok, 2),
      portfolioReturnPct:
        baseEquity > 0 ? roundTo(((p.equityValueNok - baseEquity) / baseEquity) * 100, 2) : 0,
      totalPortfolioValueNok: roundTo(p.totalPortfolioValueNok, 2),
      totalPortfolioReturnPct: roundTo((twrCumulativeFactor - 1) * 100, 2),
      osebxReturnPct:
        baseOsebx && p.osebx !== null
          ? roundTo(((p.osebx - baseOsebx) / baseOsebx) * 100, 2)
          : null,
      sp500ReturnPct:
        baseSp500 && p.sp500 !== null
          ? roundTo(((p.sp500 - baseSp500) / baseSp500) * 100, 2)
          : null,
    };
  });

  const first = points[0];
  const last = points[points.length - 1];
  const totalReturnPct = last.portfolioReturnPct;
  const totalPortfolioReturnPct = last.totalPortfolioReturnPct ?? totalReturnPct;

  const msDiff = new Date(last.date).getTime() - new Date(first.date).getTime();
  const years = msDiff / (365.25 * 24 * 60 * 60 * 1000);
  const cagrPct =
    years >= 0.15 && baseEquity > 0 && last.portfolioValueNok > 0
      ? roundTo((Math.pow(last.portfolioValueNok / baseEquity, 1 / years) - 1) * 100, 2)
      : totalReturnPct;
  const totalPortfolioCagrPct =
    years >= 0.15 && twrCumulativeFactor > 0
      ? roundTo((Math.pow(twrCumulativeFactor, 1 / years) - 1) * 100, 2)
      : totalPortfolioReturnPct;

  return {
    mode: 'backtest',
    trackingStartDate,
    hasSufficientHistory: points.length >= 2,
    range,
    points,
    startDate: first.date,
    endDate: last.date,
    totalReturnPct,
    cagrPct,
    totalPortfolioReturnPct,
    totalPortfolioCagrPct,
    osebxReturnPct: last.osebxReturnPct,
    sp500ReturnPct: last.sp500ReturnPct,
    isFallback: anyFallback,
  };
}

/**
 * Mode: `actual_twr` (#14) — Honest Time-Weighted Return starting strictly at the user's
 * first transaction date (`trackingStartDate`), never plotting prior to `trackingStartDate`.
 * Replays actual daily share holdings & cash flows valued at daily historical price × daily FX,
 * ensuring buys, sells, opening balances, deposits, and withdrawals NEVER distort return.
 */
export function buildActualPortfolioTwrSeries(params: {
  holdings: PortfolioHolding[];
  transactions: Transaction[];
  range: HistoryRange;
  holdingHistories: Record<string, PriceHistoryResult>;
  osebxHistory: PriceHistoryResult | null;
  sp500History: PriceHistoryResult | null;
  savingsAccounts?: Account[];
  fxRates?: FxRatesResult;
  fxHistories?: Record<string, FxHistoryResult>;
  investmentCashNok?: number;
  referenceDate?: Date;
}): PortfolioPerformanceResult {
  const {
    holdings,
    transactions,
    range,
    holdingHistories,
    osebxHistory,
    sp500History,
    savingsAccounts = [],
    fxRates,
    fxHistories,
    investmentCashNok = 0,
    referenceDate = new Date(),
  } = params;

  const trackingStartDate = findTrackingStartDate(transactions);
  const emptyResult = (isFallback: boolean): PortfolioPerformanceResult => ({
    mode: 'actual_twr',
    trackingStartDate,
    hasSufficientHistory: false,
    range,
    points: [],
    startDate: trackingStartDate,
    endDate: null,
    totalReturnPct: null,
    cagrPct: null,
    totalPortfolioReturnPct: null,
    totalPortfolioCagrPct: null,
    osebxReturnPct: null,
    sp500ReturnPct: null,
    isFallback,
  });

  if (!trackingStartDate || transactions.length === 0) {
    return emptyResult(false);
  }

  const rangeCutoff = getRangeCutoffIso(range, referenceDate);
  const effectiveStart = trackingStartDate > rangeCutoff ? trackingStartDate : rangeCutoff;
  const todayIso = referenceDate.toISOString().slice(0, 10);

  // Collect all trading dates strictly >= effectiveStart and <= todayIso
  const dateSet = new Set<string>();
  const priceLookup = new Map<string, Map<string, number>>();
  const tickerCurrency = new Map<string, string>();
  const tickerFallbackPrice = new Map<string, number>();

  for (const h of holdings) {
    tickerCurrency.set(h.ticker.toUpperCase(), h.currency.toUpperCase());
    if (h.currentPrice && h.currentPrice > 0) {
      tickerFallbackPrice.set(h.ticker.toUpperCase(), h.currentPrice);
    }
  }
  for (const tx of transactions) {
    if (tx.ticker === 'CASH') continue;
    const t = tx.ticker.toUpperCase();
    if (!tickerCurrency.has(t)) tickerCurrency.set(t, tx.currency.toUpperCase());
    if (tx.price > 0) tickerFallbackPrice.set(t, tx.price);
    if (tx.date >= effectiveStart && tx.date <= todayIso) {
      dateSet.add(tx.date);
    }
  }

  let anyFallback = false;
  for (const [ticker, hist] of Object.entries(holdingHistories)) {
    const upper = ticker.toUpperCase();
    if (hist.source === 'fallback' || hist.source === 'unavailable') {
      anyFallback = true;
    }
    const map = new Map<string, number>();
    for (const pt of hist.points) {
      map.set(pt.date, pt.close);
      if (pt.date >= effectiveStart && pt.date <= todayIso) {
        dateSet.add(pt.date);
      }
    }
    priceLookup.set(upper, map);
  }

  const osebxMap = new Map<string, number>();
  if (osebxHistory) {
    if (osebxHistory.source === 'fallback' || osebxHistory.source === 'unavailable') {
      anyFallback = true;
    }
    for (const pt of osebxHistory.points) {
      osebxMap.set(pt.date, pt.close);
      if (pt.date >= effectiveStart && pt.date <= todayIso) {
        dateSet.add(pt.date);
      }
    }
  }

  const sp500Map = new Map<string, number>();
  if (sp500History) {
    if (sp500History.source === 'fallback' || sp500History.source === 'unavailable') {
      anyFallback = true;
    }
    for (const pt of sp500History.points) {
      sp500Map.set(pt.date, pt.close);
      if (pt.date >= effectiveStart && pt.date <= todayIso) {
        dateSet.add(pt.date);
      }
    }
  }

  const sortedDates = Array.from(dateSet)
    .filter((d) => d >= effectiveStart && d <= todayIso)
    .sort((a, b) => a.localeCompare(b));

  if (sortedDates.length < 2) {
    return emptyResult(anyFallback);
  }

  const effectiveFx: FxRatesResult = fxRates ?? {
    base: 'NOK',
    rates: { NOK: 1 },
    updatedAt: referenceDate.toISOString(),
    source: 'fallback',
    isStale: false,
  };
  const fxLookupByCur = buildFxLookupByDate(fxHistories);

  // Seed last-known FX & price on or before sortedDates[0]
  const firstDate = sortedDates[0];
  const lastFx = new Map<string, number>([['NOK', 1]]);
  for (const cur of new Set(tickerCurrency.values())) {
    if (cur === 'NOK') continue;
    const fxHist = fxHistories?.[cur];
    const prior = fxHist?.points.filter((p) => p.date <= firstDate);
    const seed =
      prior && prior.length > 0
        ? prior[prior.length - 1].rate
        : fxHist?.points[0]?.rate ?? effectiveFx.rates[cur] ?? 1;
    lastFx.set(cur, seed);
  }

  const lastPrice = new Map<string, number>();
  for (const [ticker, pMap] of priceLookup.entries()) {
    let seed: number | undefined;
    for (const [d, p] of pMap.entries()) {
      if (d <= firstDate) seed = p;
    }
    if (seed !== undefined) {
      lastPrice.set(ticker, seed);
    }
  }

  let lastOsebx: number | null = null;
  if (osebxHistory) {
    for (const pt of osebxHistory.points) {
      if (pt.date <= firstDate) lastOsebx = pt.close;
    }
  }
  let lastSp500: number | null = null;
  if (sp500History) {
    for (const pt of sp500History.points) {
      if (pt.date <= firstDate) lastSp500 = pt.close;
    }
  }

  // Savings replay strictly across sortedDates
  const savingsDailyMap = computeSavingsDailySeries({
    savingsAccounts,
    transactions,
    dates: sortedDates,
    fxRates: effectiveFx,
  });

  // Sort equity transactions chronologically
  const equityTxs = [...transactions]
    .filter(
      (tx) =>
        tx.ticker !== 'CASH' &&
        (tx.type === 'opening_balance' || tx.type === 'buy' || tx.type === 'sell')
    )
    .sort((a, b) => a.date.localeCompare(b.date));

  const sharesByTicker = new Map<string, number>();
  let txPtr = 0;

  // Apply all transactions STRICTLY BEFORE firstDate to initialize starting shares
  while (txPtr < equityTxs.length && equityTxs[txPtr].date < firstDate) {
    const tx = equityTxs[txPtr];
    const t = tx.ticker.toUpperCase();
    const prev = sharesByTicker.get(t) ?? 0;
    if (tx.type === 'opening_balance' || tx.type === 'buy') {
      sharesByTicker.set(t, prev + tx.shares);
      if (!lastPrice.has(t) && tx.price > 0) lastPrice.set(t, tx.price);
    } else if (tx.type === 'sell') {
      sharesByTicker.set(t, Math.max(0, prev - tx.shares));
    }
    txPtr += 1;
  }

  let equityTwrFactor = 1.0;
  let totalTwrFactor = 1.0;
  let prevEquityVal = 0;
  let prevTotalVal = 0;
  let baseOsebx: number | null = null;
  let baseSp500: number | null = null;

  const points: PortfolioPerformancePoint[] = [];

  for (let idx = 0; idx < sortedDates.length; idx += 1) {
    const date = sortedDates[idx];

    // Advance FX rates
    for (const [cur, fxMap] of fxLookupByCur.entries()) {
      const dayFx = fxMap.get(date);
      if (dayFx !== undefined && dayFx > 0) {
        lastFx.set(cur, dayFx);
      }
    }

    // Advance stock & benchmark prices
    for (const [ticker, pMap] of priceLookup.entries()) {
      const dayPrice = pMap.get(date);
      if (dayPrice !== undefined && dayPrice > 0) {
        lastPrice.set(ticker, dayPrice);
      }
    }
    const dayOsebx = osebxMap.get(date);
    if (dayOsebx !== undefined) lastOsebx = dayOsebx;
    const daySp500 = sp500Map.get(date);
    if (daySp500 !== undefined) lastSp500 = daySp500;

    // Apply equity transactions occurring on or before `date` and record external cash flows
    let equityExternalFlowNok = 0;
    while (txPtr < equityTxs.length && equityTxs[txPtr].date <= date) {
      const tx = equityTxs[txPtr];
      const t = tx.ticker.toUpperCase();
      const cur = tickerCurrency.get(t) ?? tx.currency.toUpperCase();
      const dayPrice = lastPrice.get(t) ?? tx.price;
      const dayFx = cur === 'NOK' ? 1 : lastFx.get(cur) ?? (tx.fx_rate > 0 ? tx.fx_rate : 1);
      const marketFlowNok = tx.shares * dayPrice * dayFx;

      const prevShares = sharesByTicker.get(t) ?? 0;
      if (tx.type === 'opening_balance' || tx.type === 'buy') {
        sharesByTicker.set(t, prevShares + tx.shares);
        if (!lastPrice.has(t) && tx.price > 0) lastPrice.set(t, tx.price);
        if (idx > 0) {
          equityExternalFlowNok += marketFlowNok;
        }
      } else if (tx.type === 'sell') {
        sharesByTicker.set(t, Math.max(0, prevShares - tx.shares));
        if (idx > 0) {
          equityExternalFlowNok -= marketFlowNok;
        }
      }
      txPtr += 1;
    }

    // Value all currently held shares at today's price × today's FX
    let equityVal = 0;
    for (const [ticker, shares] of sharesByTicker.entries()) {
      if (shares <= 1e-8) continue;
      const cur = tickerCurrency.get(ticker) ?? 'NOK';
      const price = lastPrice.get(ticker) ?? tickerFallbackPrice.get(ticker) ?? 0;
      const fx = cur === 'NOK' ? 1 : lastFx.get(cur) ?? effectiveFx.rates[cur] ?? 1;
      equityVal += shares * price * fx;
    }

    const savingsSnap = savingsDailyMap.get(date);
    const savingsVal = savingsSnap?.totalSavingsValueNok ?? 0;
    const savingsExternalFlowNok = savingsSnap?.externalCashFlowNok ?? 0;
    const totalVal = equityVal + investmentCashNok + savingsVal;

    if (idx === 0) {
      prevEquityVal = equityVal;
      prevTotalVal = totalVal;
      baseOsebx = lastOsebx;
      baseSp500 = lastSp500;
    } else {
      if (prevEquityVal > 0) {
        const adjEndEquity = equityVal - equityExternalFlowNok;
        const eqRet = (adjEndEquity - prevEquityVal) / prevEquityVal;
        if (Number.isFinite(eqRet) && eqRet > -0.99) {
          equityTwrFactor *= 1 + eqRet;
        }
      }
      if (prevTotalVal > 0) {
        const adjEndTotal = totalVal - (equityExternalFlowNok + savingsExternalFlowNok);
        const totRet = (adjEndTotal - prevTotalVal) / prevTotalVal;
        if (Number.isFinite(totRet) && totRet > -0.99) {
          totalTwrFactor *= 1 + totRet;
        }
      }
      if (baseOsebx === null && lastOsebx !== null) baseOsebx = lastOsebx;
      if (baseSp500 === null && lastSp500 !== null) baseSp500 = lastSp500;
      prevEquityVal = equityVal;
      prevTotalVal = totalVal;
    }

    points.push({
      date,
      portfolioValueNok: roundTo(equityVal, 2),
      portfolioReturnPct: roundTo((equityTwrFactor - 1) * 100, 2),
      totalPortfolioValueNok: roundTo(totalVal, 2),
      totalPortfolioReturnPct: roundTo((totalTwrFactor - 1) * 100, 2),
      osebxReturnPct:
        baseOsebx && lastOsebx !== null
          ? roundTo(((lastOsebx - baseOsebx) / baseOsebx) * 100, 2)
          : null,
      sp500ReturnPct:
        baseSp500 && lastSp500 !== null
          ? roundTo(((lastSp500 - baseSp500) / baseSp500) * 100, 2)
          : null,
    });
  }

  const first = points[0];
  const last = points[points.length - 1];
  const totalReturnPct = last.portfolioReturnPct;
  const totalPortfolioReturnPct = last.totalPortfolioReturnPct ?? totalReturnPct;

  const msDiff = new Date(last.date).getTime() - new Date(first.date).getTime();
  const years = msDiff / (365.25 * 24 * 60 * 60 * 1000);
  const cagrPct =
    years >= 0.15 && equityTwrFactor > 0
      ? roundTo((Math.pow(equityTwrFactor, 1 / years) - 1) * 100, 2)
      : totalReturnPct;
  const totalPortfolioCagrPct =
    years >= 0.15 && totalTwrFactor > 0
      ? roundTo((Math.pow(totalTwrFactor, 1 / years) - 1) * 100, 2)
      : totalPortfolioReturnPct;

  return {
    mode: 'actual_twr',
    trackingStartDate,
    hasSufficientHistory: points.length >= 2,
    range,
    points,
    startDate: first.date,
    endDate: last.date,
    totalReturnPct,
    cagrPct,
    totalPortfolioReturnPct,
    totalPortfolioCagrPct,
    osebxReturnPct: last.osebxReturnPct,
    sp500ReturnPct: last.sp500ReturnPct,
    isFallback: anyFallback,
  };
}
