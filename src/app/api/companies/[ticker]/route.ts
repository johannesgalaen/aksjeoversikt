import { NextRequest, NextResponse } from 'next/server';
import { handleApiError } from '@/lib/api-helpers';
import { sanitizeTicker } from '@/lib/data-dir';
import { computeDividendsPortfolio } from '@/lib/dividends';
import { loadPortfolioUniverse } from '@/lib/loader';
import {
  getCompanyNews,
  getDividendMarketHistory,
  getPriceHistory,
  lookupCompany,
} from '@/lib/market-data';
import { extractChartTradeMarkers } from '@/lib/portfolio';
import { historyRangeSchema, renameCompanyTickerSchema } from '@/lib/schemas';
import {
  deleteCompany,
  listCompanyTickers,
  listQuarterNotes,
  NotFoundError,
  readValuationHistory,
  renameCompanyTicker,
  writeCompany,
} from '@/lib/storage';
import { splitThesisMarkdown } from '@/lib/thesis-markdown';
import { computeCompanyValuation } from '@/lib/valuation';
import type { CompanyDetailResponse } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

interface RouteContext {
  params: Promise<{ ticker: string }>;
}

export async function GET(
  request: NextRequest,
  context: RouteContext
): Promise<NextResponse> {
  try {
    const { ticker: rawTicker } = await context.params;
    const ticker = sanitizeTicker(decodeURIComponent(rawTicker));

    const rawRange = request.nextUrl.searchParams.get('range') ?? '1Y';
    const parsedRange = historyRangeSchema.safeParse(rawRange.toUpperCase());
    const range = parsedRange.success ? parsedRange.data : '1Y';

    const universe = await loadPortfolioUniverse();
    const company = universe.companies.find((c) => c.ticker.toUpperCase() === ticker);

    if (!company) {
      throw new NotFoundError(`Fant ikke selskap med ticker "${ticker}".`);
    }

    const thesis = universe.theses[company.ticker];
    const valuation = universe.valuations[company.ticker];
    const dividendsConfig = universe.dividendsConfigs[company.ticker] ?? null;
    const quartersConfig = universe.quarters[company.ticker] ?? {
      ticker: company.ticker,
      currency: company.currency,
      custom_kpis: [],
      quarters: [],
    };
    const quote = universe.quotes[company.ticker];
    const fxRateToNok =
      company.currency.toUpperCase() === 'NOK'
        ? 1
        : universe.fxRates.rates[company.currency.toUpperCase()] ?? 1;

    const holding =
      universe.portfolioState.holdings.find((h) => h.ticker.toUpperCase() === ticker) ?? null;

    const companyTransactions = universe.transactions
      .filter((tx) => tx.ticker.toUpperCase() === ticker)
      .sort((a, b) => b.date.localeCompare(a.date));

    const chartMarkers = extractChartTradeMarkers(universe.transactions, ticker);

    const effectivePrice = quote?.price ?? valuation?.current_price_override ?? null;

    const [history, quarterNotes, newsResult, valuationHistory, divMarketHist] =
      await Promise.all([
        getPriceHistory(company.ticker, range, effectivePrice, company.currency),
        listQuarterNotes(company.ticker, universe.dataDir.dir),
        getCompanyNews([company], { ticker: company.ticker, limit: 15 }),
        readValuationHistory(company.ticker, universe.dataDir.dir),
        getDividendMarketHistory(company.ticker, company.currency),
      ]);

    const effectiveValuation = valuation ?? {
      ticker: company.ticker,
      currency: company.currency,
      active_model: 'driver' as const,
      horizon_years: 4,
      is_evaluated: false,
      current_price_override: effectivePrice,
      buy_below: null,
      sell_above: null,
      baseline: {
        revenue_per_share: null,
        eps: null,
        fcf_per_share: null,
        net_debt_per_share: 0,
        shares_millions: null,
      },
      probabilities: { bear: 25, base: 50, bull: 25 },
      driver_model: {
        metric: 'eps' as const,
        multiple_label: 'P/E',
        scenarios: {
          bear: { metric_cagr_pct: 2, buyback_pct: 0, dividend_yield_pct: 0, exit_multiple: 10 },
          base: { metric_cagr_pct: 8, buyback_pct: 0, dividend_yield_pct: 0, exit_multiple: 15 },
          bull: { metric_cagr_pct: 14, buyback_pct: 0, dividend_yield_pct: 0, exit_multiple: 20 },
        },
      },
      dcf_model: {
        fcf_per_share: null,
        growth_years_1_5_pct: 8,
        discount_rate_pct: 10,
        terminal_growth_pct: 2,
        net_debt_per_share: 0,
      },
      target_price_model: {
        dividend_yield_pct: 0,
        scenarios: { bear: null, base: null, bull: null },
      },
    };

    const valuationSummary = computeCompanyValuation(effectiveValuation, quote?.price ?? null, {
      hasHistory: valuationHistory.length > 0,
    });

    const dividendPortfolio = computeDividendsPortfolio({
      dataSource: universe.dataSource,
      companies: [company],
      holdings: holding ? [holding] : [],
      transactions: companyTransactions,
      valuations: { [company.ticker]: effectiveValuation },
      quarters: { [company.ticker]: quartersConfig },
      dividendsConfigs: { [company.ticker]: dividendsConfig },
      marketHistories: { [company.ticker]: divMarketHist },
      quotes: { [company.ticker]: quote },
      fxRates: universe.fxRates,
    });
    const dividendSummary = dividendPortfolio.stocks[0] ?? null;

    const fallbackThesis = {
      frontmatter: {
        ticker: company.ticker,
        status: company.status,
        conviction: 'Middels' as const,
        target_weight_pct: 0,
        last_updated: new Date().toISOString().slice(0, 10),
      },
      content: `# ${company.name} (${company.ticker})\n\n**Kjernetese:** `,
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
    const effectiveThesis = thesis ?? {
      ...fallbackThesis,
      structured: splitThesisMarkdown(fallbackThesis),
    };

    const payload: CompanyDetailResponse = {
      dataSource: universe.dataSource,
      company,
      quote,
      fxRateToNok,
      holding,
      transactions: companyTransactions,
      chartMarkers,
      history,
      thesis: effectiveThesis,
      valuation: effectiveValuation,
      valuationSummary,
      valuationHistory,
      dividendsConfig,
      dividendSummary,
      quarters: {
        config: quartersConfig,
        notes: quarterNotes,
      },
      news: newsResult.items,
    };

    return NextResponse.json(payload);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  request: NextRequest,
  context: RouteContext
): Promise<NextResponse> {
  try {
    const { ticker: rawTicker } = await context.params;
    const ticker = sanitizeTicker(decodeURIComponent(rawTicker));
    const deleteTxParam = request.nextUrl.searchParams.get('deleteTransactions');
    const deleteTransactions = deleteTxParam === 'true' || deleteTxParam === '1';

    const result = await deleteCompany(ticker, { deleteTransactions });
    return NextResponse.json({
      ok: true,
      ...result,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(
  request: NextRequest,
  context: RouteContext
): Promise<NextResponse> {
  try {
    const { ticker: rawTicker } = await context.params;
    const oldTicker = sanitizeTicker(decodeURIComponent(rawTicker));
    const body: unknown = await request.json();
    const { newTicker } = renameCompanyTickerSchema.parse(body);

    const renamed = await renameCompanyTicker(oldTicker, newTicker);
    let finalCompany = renamed.company;
    let enrichedFromLookup = false;

    // Best-effort metadata enrichment from Yahoo lookup when existing metadata is placeholder/incomplete
    try {
      const existingTickers = await listCompanyTickers();
      const lookup = await lookupCompany(renamed.newTicker, existingTickers);
      if (lookup.found && lookup.company) {
        const c = lookup.company;
        const hasPlaceholderName =
          !finalCompany.name ||
          finalCompany.name.toUpperCase() === oldTicker ||
          finalCompany.name.toUpperCase() === renamed.newTicker;
        const hasPlaceholderSector = !finalCompany.sector || finalCompany.sector === 'Annet';
        const hasPlaceholderCountry = !finalCompany.country || finalCompany.country === 'Ukjent';
        const hasMissingExchange = !finalCompany.exchange;

        if (
          hasPlaceholderName ||
          hasPlaceholderSector ||
          hasPlaceholderCountry ||
          hasMissingExchange ||
          c.asset_type === 'index_fund'
        ) {
          finalCompany = await writeCompany({
            ...finalCompany,
            name: hasPlaceholderName && c.name ? c.name : finalCompany.name,
            exchange: hasMissingExchange && c.exchange ? c.exchange : finalCompany.exchange,
            currency: c.currency || finalCompany.currency,
            sector: hasPlaceholderSector && c.sector ? c.sector : finalCompany.sector,
            country: hasPlaceholderCountry && c.country ? c.country : finalCompany.country,
            asset_type: c.asset_type ?? finalCompany.asset_type ?? 'equity',
            website: finalCompany.website || c.website,
            ir_url: finalCompany.ir_url || c.ir_url,
            next_earnings_date: finalCompany.next_earnings_date || c.next_earnings_date || null,
          });
          enrichedFromLookup = true;
        }
      }
    } catch {
      // Offline or lookup unavailable — renamed files remain valid
    }

    return NextResponse.json({
      ok: true,
      oldTicker: renamed.oldTicker,
      newTicker: renamed.newTicker,
      company: finalCompany,
      updatedTransactionsCount: renamed.updatedTransactionsCount,
      enrichedFromLookup,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
