import { computeCompanyValuation } from './valuation';
import type {
  Account,
  AccountHoldingPosition,
  AccountSummary,
  ChartTradeMarker,
  CompanyConfig,
  CompanyQuartersFile,
  ExposureSlice,
  FollowUpItem,
  FxRatesResult,
  HistoryRange,
  MarketQuote,
  PortfolioHolding,
  PortfolioPerformancePoint,
  PortfolioPerformanceResult,
  PortfolioSummaryTotals,
  PriceHistoryResult,
  ThesisDocument,
  Transaction,
  ValuationComputation,
  ValuationConfig,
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
    if (tx.type === 'deposit' || tx.type === 'withdrawal' || tx.ticker === 'CASH') {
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

  // Evaluate per-company valuations
  const valuationsByTicker: Record<string, ValuationComputation | null> = {};
  for (const comp of input.companies) {
    const valCfg = input.valuations[comp.ticker];
    const quote = input.quotes[comp.ticker];
    valuationsByTicker[comp.ticker] = valCfg
      ? computeCompanyValuation(valCfg, quote?.price ?? null)
      : null;
  }

  // Gather all tickers present in ledgers or companies
  const allTickers = Array.from(
    new Set([...Object.keys(ledgers), ...input.companies.map((c) => c.ticker.toUpperCase())])
  );

  // First pass: compute raw equity holdings & totals
  let equityValueNok = 0;
  let totalCostBasisNok = 0;
  let totalRealizedGainNok = 0;
  let totalDividendsNok = 0;
  let dailyChangeNokTotal = 0;
  let previousEquityValueNok = 0;

  const accountEquityMap = new Map<string, number>();
  const accountHoldingsCount = new Map<string, number>();

  interface PreliminaryHolding {
    ticker: string;
    company: CompanyConfig;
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
      tags: [],
    };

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
    const gavLocal = ledger.shares > 0 ? ledger.costBasisLocal / ledger.shares : 0;

    const currentPrice =
      quote?.price !== undefined && quote.price !== null && quote.price > 0
        ? quote.price
        : valCfg?.current_price_override ?? gavLocal;

    const marketValueLocal = ledger.shares * currentPrice;
    const marketValueNok = marketValueLocal * fxRateToNok;

    const dailyChangeLocal = quote?.dailyChange ?? 0;
    const dailyChangeNok = ledger.shares * dailyChangeLocal * fxRateToNok;
    const prevPrice = quote?.previousClose ?? currentPrice;
    previousEquityValueNok += ledger.shares * prevPrice * fxRateToNok;

    equityValueNok += marketValueNok;
    totalCostBasisNok += ledger.costBasisNok;
    dailyChangeNokTotal += dailyChangeNok;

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
      positionsByAccount,
    });
  }

  // Compute account summaries — strictly separating investment vs savings (BSU/Høyrente)
  let investmentCashNok = 0;
  let savingsCashNok = 0;

  const accounts: AccountSummary[] = input.accounts.map((acc) => {
    const fx = getFxRate(acc.currency, input.fxRates);
    const cashNok = acc.cash * fx;
    const accEquityNok = accountEquityMap.get(acc.id) ?? 0;

    if (acc.category === 'savings') {
      savingsCashNok += cashNok;
    } else {
      investmentCashNok += cashNok;
    }

    return {
      ...acc,
      cashNok: roundTo(cashNok, 2),
      equityValueNok: roundTo(accEquityNok, 2),
      totalValueNok: roundTo(cashNok + accEquityNok, 2),
      holdingsCount: accountHoldingsCount.get(acc.id) ?? 0,
    };
  });

  const totalInvestmentValueNok = equityValueNok + investmentCashNok;
  const totalWealthWithSavingsNok = totalInvestmentValueNok + savingsCashNok;

  // Second pass: finalize holdings with strictly equity-only weights (NEVER includes savings!)
  const holdings: PortfolioHolding[] = prelimHoldings
    .map((item) => {
      const gavLocal = item.ledger.shares > 0 ? item.ledger.costBasisLocal / item.ledger.shares : 0;
      const gavNok = item.ledger.shares > 0 ? item.ledger.costBasisNok / item.ledger.shares : 0;
      const unrealizedGainLocal = item.marketValueLocal - item.ledger.costBasisLocal;
      const unrealizedGainNok = item.marketValueNok - item.ledger.costBasisNok;
      const unrealizedGainPct =
        item.ledger.costBasisNok > 0 ? (unrealizedGainNok / item.ledger.costBasisNok) * 100 : 0;

      // STRICT INVARIANT: weightPct divides by equityValueNok (never savings)
      const weightPct = equityValueNok > 0 ? (item.marketValueNok / equityValueNok) * 100 : 0;
      const weightOfInvestmentPortfolioPct =
        totalInvestmentValueNok > 0 ? (item.marketValueNok / totalInvestmentValueNok) * 100 : 0;

      const targetWeightPct = item.thesis?.frontmatter.target_weight_pct ?? 0;
      const weightDiffPct = weightPct - targetWeightPct;

      return {
        ticker: item.ticker,
        name: item.company.name,
        exchange: item.company.exchange,
        currency: item.company.currency,
        sector: item.company.sector,
        country: item.company.country,
        status: item.company.status,
        shares: roundTo(item.ledger.shares, 6),
        gavLocal: roundTo(gavLocal, 2),
        gavNok: roundTo(gavNok, 2),
        currentPrice: item.currentPrice !== null ? roundTo(item.currentPrice, 2) : null,
        fxRateToNok: roundTo(item.fxRateToNok, 4),
        dailyChangeLocal: item.quote?.dailyChange ?? null,
        dailyChangePct: item.quote?.dailyChangePct ?? null,
        dailyChangeNok: roundTo(item.dailyChangeNok, 2),
        marketValueLocal: roundTo(item.marketValueLocal, 2),
        marketValueNok: roundTo(item.marketValueNok, 2),
        costBasisLocal: roundTo(item.ledger.costBasisLocal, 2),
        costBasisNok: roundTo(item.ledger.costBasisNok, 2),
        unrealizedGainLocal: roundTo(unrealizedGainLocal, 2),
        unrealizedGainNok: roundTo(unrealizedGainNok, 2),
        unrealizedGainPct: roundTo(unrealizedGainPct, 2),
        realizedGainNok: roundTo(item.ledger.realizedGainNok, 2),
        dividendsNok: roundTo(item.ledger.dividendsNok, 2),
        weightPct: roundTo(weightPct, 2),
        weightOfInvestmentPortfolioPct: roundTo(weightOfInvestmentPortfolioPct, 2),
        targetWeightPct,
        weightDiffPct: roundTo(weightDiffPct, 2),
        conviction: item.thesis?.frontmatter.conviction ?? 'Middels',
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

  const ownedTickerSet = new Set(holdings.map((h) => h.ticker));

  // Build watchlist (companies marked watchlist OR with 0 shares)
  const watchlist: WatchlistItem[] = input.companies
    .filter((comp) => comp.status === 'watchlist' || !ownedTickerSet.has(comp.ticker.toUpperCase()))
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
        currentPrice:
          valuation?.currentPrice !== null && valuation?.currentPrice !== undefined
            ? roundTo(valuation.currentPrice, 2)
            : quote?.price ?? null,
        dailyChangePct: quote?.dailyChangePct ?? null,
        targetWeightPct: thesis?.frontmatter.target_weight_pct ?? 0,
        conviction: thesis?.frontmatter.conviction ?? 'Middels',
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

  const summary: PortfolioSummaryTotals = {
    totalWealthWithSavingsNok: roundTo(totalWealthWithSavingsNok, 2),
    totalInvestmentValueNok: roundTo(totalInvestmentValueNok, 2),
    equityValueNok: roundTo(equityValueNok, 2),
    investmentCashNok: roundTo(investmentCashNok, 2),
    savingsCashNok: roundTo(savingsCashNok, 2),
    totalCostBasisNok: roundTo(totalCostBasisNok, 2),
    totalUnrealizedGainNok: roundTo(totalUnrealizedGainNok, 2),
    totalUnrealizedGainPct: roundTo(totalUnrealizedGainPct, 2),
    totalRealizedGainNok: roundTo(totalRealizedGainNok, 2),
    totalDividendsNok: roundTo(totalDividendsNok, 2),
    totalReturnNok: roundTo(totalReturnNok, 2),
    totalReturnPct: roundTo(totalReturnPct, 2),
    dailyChangeNok: roundTo(dailyChangeNokTotal, 2),
    dailyChangePct: roundTo(dailyChangePct, 2),
    positionsCount: holdings.length,
    watchlistCount: watchlist.length,
  };

  const followUps = buildFollowUps({
    companies: input.companies,
    theses: input.theses,
    quarters: input.quarters,
    valuationsByTicker,
    referenceDate: refDate,
  });

  return {
    summary,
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
  referenceDate: Date;
}): FollowUpItem[] {
  const items: FollowUpItem[] = [];

  for (const company of params.companies) {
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

  const severityOrder: Record<FollowUpItem['severity'], number> = {
    high: 0,
    medium: 1,
    low: 2,
  };
  return items.sort((a, b) => severityOrder[a.severity] - severityOrder[b.severity]);
}

// ============================================================================
// Portfolio Performance Time Series + Benchmarks (OSEBX.OL & ^GSPC)
// ============================================================================

export function buildPortfolioPerformanceSeries(params: {
  holdings: PortfolioHolding[];
  range: HistoryRange;
  holdingHistories: Record<string, PriceHistoryResult>;
  osebxHistory: PriceHistoryResult | null;
  sp500History: PriceHistoryResult | null;
}): PortfolioPerformanceResult {
  const { holdings, range, holdingHistories, osebxHistory, sp500History } = params;

  if (holdings.length === 0) {
    return {
      range,
      points: [],
      startDate: null,
      endDate: null,
      totalReturnPct: null,
      cagrPct: null,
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
    if (hist.source === 'fallback') {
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
    if (osebxHistory.source === 'fallback') anyFallback = true;
    for (const pt of osebxHistory.points) {
      osebxMap.set(pt.date, pt.close);
    }
  }

  const sp500Map = new Map<string, number>();
  if (sp500History) {
    if (sp500History.source === 'fallback') anyFallback = true;
    for (const pt of sp500History.points) {
      sp500Map.set(pt.date, pt.close);
    }
  }

  const sortedDates = Array.from(dateSet).sort((a, b) => a.localeCompare(b));
  if (sortedDates.length < 2) {
    return {
      range,
      points: [],
      startDate: sortedDates[0] ?? null,
      endDate: sortedDates[0] ?? null,
      totalReturnPct: null,
      cagrPct: null,
      osebxReturnPct: null,
      sp500ReturnPct: null,
      isFallback: true,
    };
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
    valueNok: number;
    osebx: number | null;
    sp500: number | null;
  }> = [];

  for (const date of sortedDates) {
    let totalVal = 0;
    for (const h of holdings) {
      const pMap = priceLookup.get(h.ticker);
      const dayPrice = pMap?.get(date);
      if (dayPrice !== undefined) {
        lastPrice.set(h.ticker, dayPrice);
      }
      const price = lastPrice.get(h.ticker) ?? h.currentPrice ?? h.gavLocal;
      totalVal += h.shares * price * h.fxRateToNok;
    }

    const dayOsebx = osebxMap.get(date);
    if (dayOsebx !== undefined) lastOsebx = dayOsebx;

    const daySp500 = sp500Map.get(date);
    if (daySp500 !== undefined) lastSp500 = daySp500;

    rawPoints.push({
      date,
      valueNok: totalVal,
      osebx: lastOsebx,
      sp500: lastSp500,
    });
  }

  const baseVal = rawPoints[0].valueNok;
  const baseOsebx = rawPoints.find((p) => p.osebx !== null)?.osebx ?? null;
  const baseSp500 = rawPoints.find((p) => p.sp500 !== null)?.sp500 ?? null;

  const points: PortfolioPerformancePoint[] = rawPoints.map((p) => ({
    date: p.date,
    portfolioValueNok: roundTo(p.valueNok, 2),
    portfolioReturnPct: baseVal > 0 ? roundTo(((p.valueNok - baseVal) / baseVal) * 100, 2) : 0,
    osebxReturnPct:
      baseOsebx && p.osebx !== null
        ? roundTo(((p.osebx - baseOsebx) / baseOsebx) * 100, 2)
        : null,
    sp500ReturnPct:
      baseSp500 && p.sp500 !== null
        ? roundTo(((p.sp500 - baseSp500) / baseSp500) * 100, 2)
        : null,
  }));

  const first = points[0];
  const last = points[points.length - 1];
  const totalReturnPct = last.portfolioReturnPct;

  const msDiff = new Date(last.date).getTime() - new Date(first.date).getTime();
  const years = msDiff / (365.25 * 24 * 60 * 60 * 1000);
  const cagrPct =
    years >= 0.15 && baseVal > 0 && last.portfolioValueNok > 0
      ? roundTo((Math.pow(last.portfolioValueNok / baseVal, 1 / years) - 1) * 100, 2)
      : totalReturnPct;

  return {
    range,
    points,
    startDate: first.date,
    endDate: last.date,
    totalReturnPct,
    cagrPct,
    osebxReturnPct: last.osebxReturnPct,
    sp500ReturnPct: last.sp500ReturnPct,
    isFallback: anyFallback,
  };
}
