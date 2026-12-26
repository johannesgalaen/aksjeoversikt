import { getDataSourceBadge, resolveDataDir } from './data-dir';
import { getFxRatesToNok, getPriceHistory, getQuotes } from './market-data';
import { buildPortfolioPerformanceSeries, computePortfolioState, daysBetweenIso } from './portfolio';
import {
  readAccounts,
  readAllCompanies,
  readQuartersMetrics,
  readThesis,
  readTransactions,
  readValuation,
} from './storage';
import type {
  CompanyOverviewItem,
  CompanyQuartersFile,
  DataDirInfo,
  DataSourceBadge,
  GlobalDecisionLogEntry,
  HistoryRange,
  PortfolioResponse,
  PriceHistoryResult,
  ThesesResponse,
  ThesisDocument,
  ThesisOverviewItem,
  ValuationConfig,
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
  quarters: Record<string, CompanyQuartersFile | null>;
  quotes: Awaited<ReturnType<typeof getQuotes>>;
  fxRates: Awaited<ReturnType<typeof getFxRatesToNok>>;
}

export async function loadPortfolioUniverse(dir?: string): Promise<LoadedUniverse> {
  const dataDir = dir
    ? { dir, isDemo: false, source: 'env' as const }
    : resolveDataDir();
  const dataSource = getDataSourceBadge(dataDir);

  const [accounts, transactions, companies] = await Promise.all([
    readAccounts(dataDir.dir),
    readTransactions(dataDir.dir),
    readAllCompanies(dataDir.dir),
  ]);

  const [thesesArr, valuationsArr, quartersArr] = await Promise.all([
    Promise.all(companies.map(async (c) => [c.ticker, await readThesis(c.ticker, dataDir.dir)] as const)),
    Promise.all(
      companies.map(async (c) => [c.ticker, await readValuation(c.ticker, dataDir.dir)] as const)
    ),
    Promise.all(
      companies.map(
        async (c) => [c.ticker, await readQuartersMetrics(c.ticker, dataDir.dir)] as const
      )
    ),
  ]);

  const theses = Object.fromEntries(thesesArr);
  const valuations = Object.fromEntries(valuationsArr);
  const quarters = Object.fromEntries(quartersArr);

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
    quarters,
    quotes,
    fxRates,
  });

  return {
    dataDir,
    dataSource,
    portfolioState,
    companies,
    accounts,
    transactions,
    theses,
    valuations,
    quarters,
    quotes,
    fxRates,
  };
}

export async function loadPortfolioResponse(
  range: HistoryRange = '1Y',
  dir?: string
): Promise<PortfolioResponse> {
  const universe = await loadPortfolioUniverse(dir);
  const { portfolioState } = universe;

  const historyTasks = portfolioState.holdings.map(async (h) => {
    const hist = await getPriceHistory(h.ticker, range, h.currentPrice, h.currency);
    return [h.ticker, hist] as const;
  });

  const [holdingHistEntries, osebxHistory, sp500History] = await Promise.all([
    Promise.all(historyTasks),
    getPriceHistory('OSEBX.OL', range, 1480, 'NOK'),
    getPriceHistory('^GSPC', range, 5950, 'USD'),
  ]);

  const holdingHistories: Record<string, PriceHistoryResult> =
    Object.fromEntries(holdingHistEntries);

  const performanceSeries = buildPortfolioPerformanceSeries({
    holdings: portfolioState.holdings,
    range,
    holdingHistories,
    osebxHistory,
    sp500History,
  });

  return {
    dataSource: universe.dataSource,
    summary: portfolioState.summary,
    accounts: portfolioState.accounts,
    holdings: portfolioState.holdings,
    watchlist: portfolioState.watchlist,
    exposures: portfolioState.exposures,
    followUps: portfolioState.followUps,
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
    const thesis = universe.theses[company.ticker];
    const valComp = universe.portfolioState.valuationsByTicker[company.ticker];
    const qFile = universe.quarters[company.ticker];
    const entries = qFile ? [...qFile.quarters].sort((a, b) => b.period.localeCompare(a.period)) : [];
    const latest = entries[0] ?? null;
    const unreviewedCount = entries.filter((q) => !q.reviewed).length;

    return {
      company,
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
      status: company.status,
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
