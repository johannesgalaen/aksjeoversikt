import path from 'node:path';
import { getDataSourceBadge, resolveDataDir } from './data-dir';
import { buildDividendChangeFollowUps, computeDividendsPortfolio } from './dividends';
import {
  getDividendMarketHistory,
  getFxHistory,
  getFxRatesToNok,
  getPriceHistory,
  getQuotes,
} from './market-data';
import {
  buildActualPortfolioTwrSeries,
  buildPortfolioPerformanceSeries,
  computePortfolioState,
  daysBetweenIso,
} from './portfolio';
import {
  readAccounts,
  readAllCompanies,
  readDividendsConfig,
  readQuartersMetrics,
  readThesis,
  readTransactions,
  readValuation,
  readValuationHistory,
  syncAutomaticSavingsInterest,
} from './storage';
import type {
  CompanyDividendsConfig,
  CompanyOverviewItem,
  CompanyQuartersFile,
  DataDirInfo,
  DataSourceBadge,
  DividendMarketHistory,
  DividendSnowballParams,
  DividendsResponse,
  FxHistoryResult,
  GlobalDecisionLogEntry,
  HistoryRange,
  PerformanceSeriesMode,
  PortfolioResponse,
  PriceHistoryResult,
  ThesesResponse,
  ThesisDocument,
  ThesisOverviewItem,
  ValuationConfig,
  ValuationHistoryEntry,
} from './types';

export interface LoadedUniverse {
  dataDir: DataDirInfo;
  dataSource: DataSourceBadge;
  portfolioState: ReturnType<typeof computePortfolioState>;
  companies: Awaited<ReturnType<typeof readAllCompanies>>;
  accounts: Awaited<ReturnType<typeof readAccounts>>;
  transactions: Awaited<ReturnType<typeof readTransactions>>;
  theses: Record<string, ThesisDocument | null>;
  valuations: Record<string, ValuationConfig | null>;
  valuationHistories: Record<string, ValuationHistoryEntry[]>;
  quarters: Record<string, CompanyQuartersFile | null>;
  dividendsConfigs: Record<string, CompanyDividendsConfig | null>;
  quotes: Awaited<ReturnType<typeof getQuotes>>;
  fxRates: Awaited<ReturnType<typeof getFxRatesToNok>>;
}

export async function loadPortfolioUniverse(dir?: string): Promise<LoadedUniverse> {
  const dataDir = dir
    ? { dir, isDemo: false, source: 'env' as const }
    : resolveDataDir();
  const dataSource = getDataSourceBadge(dataDir);

  // #25: Auto-book completed savings interest payouts — NEVER mutate demo-data (even via DATA_DIR=./demo-data)!
  const defaultDemoDir = path.resolve(process.cwd(), 'demo-data');
  const isDemoPath =
    dataDir.isDemo ||
    dataDir.source === 'demo' ||
    path.resolve(dataDir.dir) === defaultDemoDir;
  if (!isDemoPath) {
    await syncAutomaticSavingsInterest(dataDir.dir).catch(() => undefined);
  }

  const [accounts, transactions, companies] = await Promise.all([
    readAccounts(dataDir.dir),
    readTransactions(dataDir.dir),
    readAllCompanies(dataDir.dir),
  ]);

  const [thesesArr, valuationsArr, valHistoriesArr, quartersArr, dividendsArr] =
    await Promise.all([
      Promise.all(
        companies.map(async (c) => [c.ticker, await readThesis(c.ticker, dataDir.dir)] as const)
      ),
      Promise.all(
        companies.map(
          async (c) => [c.ticker, await readValuation(c.ticker, dataDir.dir)] as const
        )
      ),
      Promise.all(
        companies.map(
          async (c) => [c.ticker, await readValuationHistory(c.ticker, dataDir.dir)] as const
        )
      ),
      Promise.all(
        companies.map(
          async (c) => [c.ticker, await readQuartersMetrics(c.ticker, dataDir.dir)] as const
        )
      ),
      Promise.all(
        companies.map(
          async (c) => [c.ticker, await readDividendsConfig(c.ticker, dataDir.dir)] as const
        )
      ),
    ]);

  const theses = Object.fromEntries(thesesArr);
  const valuations = Object.fromEntries(valuationsArr);
  const valuationHistories = Object.fromEntries(valHistoriesArr);
  const quarters = Object.fromEntries(quartersArr);
  const dividendsConfigs = Object.fromEntries(dividendsArr);

  const fallbackMap: Record<string, { price: number | null; currency: string }> = {};
  const currencies: string[] = [];

  for (const c of companies) {
    fallbackMap[c.ticker] = {
      price: valuations[c.ticker]?.current_price_override ?? null,
      currency: c.currency,
    };
    currencies.push(c.currency);
  }
  for (const a of accounts) {
    currencies.push(a.currency);
  }
  for (const tx of transactions) {
    if (tx.ticker !== 'CASH' && !fallbackMap[tx.ticker]) {
      fallbackMap[tx.ticker] = { price: tx.price, currency: tx.currency };
    }
    currencies.push(tx.currency);
  }

  const allTickers = Object.keys(fallbackMap);

  const [quotes, fxRates] = await Promise.all([
    getQuotes(allTickers, fallbackMap),
    getFxRatesToNok(currencies),
  ]);

  const portfolioState = computePortfolioState({
    accounts,
    transactions,
    companies,
    theses,
    valuations,
    valuationHistories,
    quarters,
    quotes,
    fxRates,
  });

  // #27: Hard Watchlist/Portfolio invariant across EVERY API endpoint (incl. /api/dividends, /api/companies, /api/theses)
  const ownedTickers = new Set(
    portfolioState.holdings.filter((h) => h.shares > 0).map((h) => h.ticker.toUpperCase())
  );
  const normalizedCompanies = companies.map((c) =>
    ownedTickers.has(c.ticker.toUpperCase()) && c.status !== 'portfolio'
      ? { ...c, status: 'portfolio' as const }
      : c
  );

  return {
    dataDir,
    dataSource,
    portfolioState,
    companies: normalizedCompanies,
    accounts,
    transactions,
    theses,
    valuations,
    valuationHistories,
    quarters,
    dividendsConfigs,
    quotes,
    fxRates,
  };
}

export async function loadDividendsResponse(
  snowballOptions?: Partial<DividendSnowballParams>,
  dir?: string
): Promise<DividendsResponse> {
  const universe = await loadPortfolioUniverse(dir);

  const marketEntries = await Promise.all(
    universe.companies.map(async (c) => {
      const hist = await getDividendMarketHistory(c.ticker, c.currency);
      return [c.ticker, hist] as const;
    })
  );
  const marketHistories: Record<string, DividendMarketHistory | null> =
    Object.fromEntries(marketEntries);

  return computeDividendsPortfolio({
    dataSource: universe.dataSource,
    companies: universe.companies,
    holdings: universe.portfolioState.holdings,
    transactions: universe.transactions,
    accounts: universe.accounts,
    valuations: universe.valuations,
    quarters: universe.quarters,
    dividendsConfigs: universe.dividendsConfigs,
    marketHistories,
    quotes: universe.quotes,
    fxRates: universe.fxRates,
    snowballOptions,
  });
}

export async function loadPortfolioResponse(
  range: HistoryRange = '1Y',
  dir?: string,
  mode: PerformanceSeriesMode = 'actual_twr'
): Promise<PortfolioResponse> {
  const universe = await loadPortfolioUniverse(dir);
  const { portfolioState } = universe;

  // Gather all tickers held currently or historically in transactions
  const allEquityTickers = Array.from(
    new Set([
      ...portfolioState.holdings.map((h) => h.ticker.toUpperCase()),
      ...universe.transactions
        .filter((tx) => tx.ticker !== 'CASH')
        .map((tx) => tx.ticker.toUpperCase()),
    ])
  );

  const historyTasks = allEquityTickers.map(async (ticker) => {
    const h = portfolioState.holdings.find((item) => item.ticker.toUpperCase() === ticker);
    const comp = universe.companies.find((c) => c.ticker.toUpperCase() === ticker);
    const hist = await getPriceHistory(
      ticker,
      range,
      h?.currentPrice ?? null,
      h?.currency ?? comp?.currency ?? 'NOK'
    );
    return [ticker, hist] as const;
  });

  const nonNokCurrencies = Array.from(
    new Set([
      ...portfolioState.holdings.map((h) => h.currency.toUpperCase()),
      ...universe.transactions.map((tx) => tx.currency.toUpperCase()),
    ])
  ).filter((c) => c && c !== 'NOK');

  const fxHistoryTasks = nonNokCurrencies.map(async (cur) => {
    const fxHist = await getFxHistory(cur, range);
    return [cur, fxHist] as const;
  });

  const dividendHistoryTasks = universe.companies.map(async (c) => {
    const hist = await getDividendMarketHistory(c.ticker, c.currency);
    return [c.ticker, hist] as const;
  });

  const [holdingHistEntries, osebxHistory, sp500History, divHistEntries, fxHistEntries] =
    await Promise.all([
      Promise.all(historyTasks),
      getPriceHistory('OSEBX.OL', range, 1480, 'NOK'),
      getPriceHistory('^GSPC', range, 5950, 'USD'),
      Promise.all(dividendHistoryTasks),
      Promise.all(fxHistoryTasks),
    ]);

  const holdingHistories: Record<string, PriceHistoryResult> =
    Object.fromEntries(holdingHistEntries);
  const dividendMarketHistories: Record<string, DividendMarketHistory | null> =
    Object.fromEntries(divHistEntries);
  const fxHistories: Record<string, FxHistoryResult> = Object.fromEntries(fxHistEntries);

  const savingsAccounts = universe.accounts.filter((a) => a.category === 'savings');

  const performanceSeries =
    mode === 'backtest'
      ? buildPortfolioPerformanceSeries({
          holdings: portfolioState.holdings,
          range,
          holdingHistories,
          osebxHistory,
          sp500History,
          savingsAccounts,
          transactions: universe.transactions,
          fxRates: universe.fxRates,
          fxHistories,
          investmentCashNok: portfolioState.summary.investmentCashNok,
        })
      : buildActualPortfolioTwrSeries({
          holdings: portfolioState.holdings,
          transactions: universe.transactions,
          range,
          holdingHistories,
          osebxHistory,
          sp500History,
          savingsAccounts,
          fxRates: universe.fxRates,
          fxHistories,
          investmentCashNok: portfolioState.summary.investmentCashNok,
        });

  // Enrich followUps with recent dividend changes (increases, cuts, extraordinary)
  const divPortfolio = computeDividendsPortfolio({
    dataSource: universe.dataSource,
    companies: universe.companies,
    holdings: portfolioState.holdings,
    transactions: universe.transactions,
    accounts: universe.accounts,
    valuations: universe.valuations,
    quarters: universe.quarters,
    dividendsConfigs: universe.dividendsConfigs,
    marketHistories: dividendMarketHistories,
    quotes: universe.quotes,
    fxRates: universe.fxRates,
  });
  const dividendFollowUps = buildDividendChangeFollowUps(divPortfolio.recentChanges);
  const severityOrder = { high: 0, medium: 1, low: 2 } as const;
  const combinedFollowUps = [...portfolioState.followUps, ...dividendFollowUps].sort(
    (a, b) => severityOrder[a.severity] - severityOrder[b.severity]
  );

  return {
    dataSource: universe.dataSource,
    summary: portfolioState.summary,
    savingsSummary: portfolioState.savingsSummary,
    accounts: portfolioState.accounts,
    holdings: portfolioState.holdings,
    watchlist: portfolioState.watchlist,
    exposures: portfolioState.exposures,
    followUps: combinedFollowUps,
    performanceSeries,
    fxRates: universe.fxRates,
  };
}

export async function loadCompaniesOverview(
  dir?: string
): Promise<{ dataSource: DataSourceBadge; companies: CompanyOverviewItem[] }> {
  const universe = await loadPortfolioUniverse(dir);
  const holdingsByTicker = new Map(
    universe.portfolioState.holdings.map((h) => [h.ticker.toUpperCase(), h])
  );
  const now = new Date();

  const items: CompanyOverviewItem[] = universe.companies.map((company) => {
    const quote = universe.quotes[company.ticker] ?? {
      ticker: company.ticker,
      price: universe.valuations[company.ticker]?.current_price_override ?? null,
      previousClose: null,
      dailyChange: null,
      dailyChangePct: null,
      currency: company.currency,
      updatedAt: now.toISOString(),
      source: 'fallback' as const,
      isStale: true,
    };
    const fxRateToNok =
      company.currency.toUpperCase() === 'NOK'
        ? 1
        : universe.fxRates.rates[company.currency.toUpperCase()] ?? 1;
    const holding = holdingsByTicker.get(company.ticker.toUpperCase()) ?? null;
    // #27: Hard invariant — any held company (shares > 0) ALWAYS reports status: 'portfolio'
    const effectiveCompany =
      holding !== null && holding.shares > 0 && company.status !== 'portfolio'
        ? { ...company, status: 'portfolio' as const }
        : company;
    const thesis = universe.theses[company.ticker];
    const valComp = universe.portfolioState.valuationsByTicker[company.ticker];
    const qFile = universe.quarters[company.ticker];
    const entries = qFile ? [...qFile.quarters].sort((a, b) => b.period.localeCompare(a.period)) : [];
    const latest = entries[0] ?? null;
    const unreviewedCount = entries.filter((q) => !q.reviewed).length;

    return {
      company: effectiveCompany,
      quote,
      fxRateToNok,
      holding,
      thesis: {
        conviction: thesis?.frontmatter.conviction ?? 'Middels',
        targetWeightPct: thesis?.frontmatter.target_weight_pct ?? 0,
        lastUpdated: thesis?.frontmatter.last_updated ?? '',
        daysSinceUpdate: daysBetweenIso(thesis?.frontmatter.last_updated, now),
        coreThesis: thesis?.sections.coreThesis ?? '',
      },
      valuation: {
        activeModel: valComp?.activeModel ?? 'driver',
        horizonYears: valComp?.horizonYears ?? 4,
        isEvaluated: valComp?.isEvaluated ?? false,
        weightedCagrPct: valComp?.weightedCagrPct ?? null,
        bearCagrPct: valComp?.bearCagrPct ?? null,
        baseCagrPct: valComp?.baseCagrPct ?? null,
        bullCagrPct: valComp?.bullCagrPct ?? null,
        marginOfSafetyPct: valComp?.marginOfSafetyPct ?? null,
        intrinsicValue: valComp?.intrinsicValue ?? null,
        triggerStatus: valComp?.triggerStatus ?? 'in_range',
        buyBelow: valComp?.buyBelow ?? null,
        sellAbove: valComp?.sellAbove ?? null,
      },
      quarters: {
        latest,
        unreviewedCount,
        totalCount: entries.length,
        entries,
      },
    };
  });

  return {
    dataSource: universe.dataSource,
    companies: items,
  };
}

export async function loadThesesOverview(dir?: string): Promise<ThesesResponse> {
  const universe = await loadPortfolioUniverse(dir);
  const holdingsByTicker = new Map(
    universe.portfolioState.holdings.map((h) => [h.ticker.toUpperCase(), h])
  );
  const now = new Date();

  const thesesList: ThesisOverviewItem[] = [];
  const decisionLog: GlobalDecisionLogEntry[] = [];

  for (const company of universe.companies) {
    const thesis = universe.theses[company.ticker];
    const holding = holdingsByTicker.get(company.ticker.toUpperCase()) ?? null;
    const valComp = universe.portfolioState.valuationsByTicker[company.ticker];
    const effectiveStatus =
      holding !== null && holding.shares > 0 ? ('portfolio' as const) : company.status;

    const actualWeightPct = holding?.weightPct ?? 0;
    const targetWeightPct = thesis?.frontmatter.target_weight_pct ?? 0;
    const lastUpdated = thesis?.frontmatter.last_updated ?? '';
    const daysSinceUpdate = daysBetweenIso(lastUpdated, now);

    thesesList.push({
      ticker: company.ticker,
      companyName: company.name,
      sector: company.sector,
      country: company.country,
      currency: company.currency,
      status: effectiveStatus,
      conviction: thesis?.frontmatter.conviction ?? 'Middels',
      actualWeightPct,
      targetWeightPct,
      weightDiffPct: Math.round((actualWeightPct - targetWeightPct) * 100) / 100,
      lastUpdated,
      daysSinceUpdate,
      isStale: daysSinceUpdate !== null && daysSinceUpdate > 150,
      coreThesis: thesis?.sections.coreThesis ?? '',
      killCriteriaCount: thesis?.sections.killCriteria.length ?? 0,
      decisionCount: thesis?.sections.decisionLog.length ?? 0,
      weightedCagrPct: valComp?.weightedCagrPct ?? null,
      triggerStatus: valComp?.triggerStatus ?? 'in_range',
    });

    if (thesis) {
      for (const entry of thesis.sections.decisionLog) {
        decisionLog.push({
          ...entry,
          ticker: company.ticker,
          companyName: company.name,
          status: company.status,
        });
      }
    }
  }

  decisionLog.sort((a, b) => b.date.localeCompare(a.date));

  return {
    dataSource: universe.dataSource,
    theses: thesesList,
    decisionLog,
  };
}
