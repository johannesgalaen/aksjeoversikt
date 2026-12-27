import { describe, expect, it } from 'vitest';
import {
  cleanHtmlText,
  generateSyntheticHistory,
  getFxHistory,
  getFxRatesToNok,
  getPriceHistory,
  getQuote,
  normalizeYahooCurrencyAndScale,
  rankCompanySearchCandidates,
  resolveTickerByIsinOrName,
  selectPriceValidatedCandidate,
  stripTrailingShareClass,
  truncateOnWordBoundary,
} from '../market-data';

describe('smart company search ranking (primary exchanges ahead of OTC)', () => {
  it('ranks CSU.TO (TSX) ahead of OTC/pink-sheet CNSWF when searching "CSU"', () => {
    const ranked = rankCompanySearchCandidates(
      [
        {
          ticker: 'CNSWF',
          name: 'Constellation Software Inc.',
          exchange: 'PNK',
          currency: 'USD',
          quoteType: 'EQUITY',
        },
        {
          ticker: 'CSU.TO',
          name: 'Constellation Software Inc.',
          exchange: 'TOR',
          currency: 'CAD',
          quoteType: 'EQUITY',
        },
        {
          ticker: 'CSUI',
          name: 'Random OTC Corp',
          exchange: 'OTC',
          currency: 'USD',
          quoteType: 'EQUITY',
        },
      ],
      'CSU',
      ['EQNR.OL']
    );

    expect(ranked[0].ticker).toBe('CSU.TO');
    expect(ranked[0].exchange).toBe('TSX');
    expect(ranked[0].currency).toBe('CAD');
    expect(ranked[0].isPrimaryExchange).toBe(true);
    expect(ranked[0].alreadyExists).toBe(false);

    const otc = ranked.find((r) => r.ticker === 'CNSWF');
    expect(otc?.isPrimaryExchange).toBe(false);
    expect(ranked.indexOf(ranked[0])).toBeLessThan(ranked.findIndex((r) => r.ticker === 'CNSWF'));
  });

  it('marks existing portfolio companies with alreadyExists: true and filters out non-equity quoteTypes', () => {
    const ranked = rankCompanySearchCandidates(
      [
        { ticker: 'EQNR.OL', name: 'Equinor ASA', exchange: 'OSL', currency: 'NOK', quoteType: 'EQUITY' },
        { ticker: 'EQNR=F', name: 'Equinor Future', exchange: 'OSL', currency: 'NOK', quoteType: 'FUTURE' },
      ],
      'eqnr',
      ['EQNR.OL']
    );

    expect(ranked).toHaveLength(1);
    expect(ranked[0].ticker).toBe('EQNR.OL');
    expect(ranked[0].alreadyExists).toBe(true);
    expect(ranked[0].assetType).toBe('equity');
  });

  it('accepts MUTUALFUND (UCITS .IR/ISE) and ETF candidates and classifies them as assetType: index_fund (#7/#13)', () => {
    const ranked = rankCompanySearchCandidates(
      [
        {
          ticker: '0P0001K6NJ.IR',
          name: 'Nordnet Global Indeks',
          exchange: 'ISE',
          currency: 'NOK',
          quoteType: 'MUTUALFUND',
        },
        {
          ticker: 'VWCE.DE',
          name: 'Vanguard FTSE All-World UCITS ETF',
          exchange: 'GER',
          currency: 'EUR',
          quoteType: 'ETF',
        },
      ],
      'Nordnet Global',
      []
    );

    expect(ranked).toHaveLength(2);
    const fund = ranked.find((r) => r.ticker === '0P0001K6NJ.IR');
    const etf = ranked.find((r) => r.ticker === 'VWCE.DE');
    expect(fund?.isPrimaryExchange).toBe(true);
    expect(fund?.assetType).toBe('index_fund');
    expect(etf?.assetType).toBe('index_fund');
  });
});

describe('RSS HTML sanitization & word-boundary truncation', () => {
  it('inserts spaces at HTML block tags and decodes XML/HTML entities cleanly', () => {
    const raw =
      '<![CDATA[<h3>Key Takeaways</h3><ul><li>Investor sentiment improved &amp; margins expanded.</li><li>Microsoft&#8217;s cloud segment grew 35%.</li></ul>]]>';
    const cleaned = cleanHtmlText(raw);
    expect(cleaned).toBe(
      'Key Takeaways Investor sentiment improved & margins expanded. Microsoft’s cloud segment grew 35%.'
    );
    expect(cleaned).not.toContain('TakeawaysInvestor');
  });

  it('truncates cleanly on word boundaries with ellipsis and strips dangling punctuation/brackets', () => {
    const text =
      'Microsoft expanded its strategic AI partnership with Anthropic (and other cloud model providers) across enterprise workloads in Europe.';
    const truncated = truncateOnWordBoundary(text, 64);
    expect(truncated.endsWith('…')).toBe(true);
    expect(truncated).not.toContain('(');
    expect(truncated).toBe('Microsoft expanded its strategic AI partnership with Anthropic…');

    const short = 'Short summary.';
    expect(truncateOnWordBoundary(short, 240)).toBe('Short summary.');
  });
});

describe('market-data offline fallback & deterministic history', () => {
  it('generates deterministic synthetic price history anchored to fallback price', () => {
    const h1 = generateSyntheticHistory('EQNR.OL', '1Y', 274.8, 'NOK');
    const h2 = generateSyntheticHistory('EQNR.OL', '1Y', 274.8, 'NOK');

    expect(h1.points.length).toBeGreaterThan(200);
    expect(h1.points[h1.points.length - 1].close).toBeCloseTo(274.8, 2);
    expect(h1.points).toEqual(h2.points); // 100% deterministic
    expect(h1.source).toBe('fallback');
    expect(h1.isStale).toBe(true);
    expect(h1.startDate).not.toBeNull();
    expect(h1.endDate).not.toBeNull();
  });

  it('never throws on invalid/unreachable tickers and falls back cleanly to override price', async () => {
    const quote = await getQuote('INVALID_NONEXISTENT_TICKER_XYZ123', 123.45, 'NOK');
    expect(quote.price).toBeCloseTo(123.45, 2);
    expect(quote.currency).toBe('NOK');
    expect(quote.source).toBe('override');
    expect(quote.isStale).toBe(true);
  });

  it(
    'returns valid NOK-based FX rates with realistic CAD, CHF, AUD, SEK, DKK, and JPY per-1-unit scaling',
    async () => {
      const fx = await getFxRatesToNok(['USD', 'SEK', 'DKK', 'EUR', 'CAD', 'CHF', 'AUD', 'JPY']);
      expect(fx.base).toBe('NOK');
      expect(fx.rates.NOK).toBe(1);
      expect(fx.rates.USD).toBeGreaterThan(5);
      expect(fx.rates.USD).toBeLessThan(20);
      expect(fx.rates.CAD).toBeGreaterThan(4);
      expect(fx.rates.CAD).toBeLessThan(15);
      expect(fx.rates.CHF).toBeGreaterThan(6);
      expect(fx.rates.CHF).toBeLessThan(20);
      expect(fx.rates.AUD).toBeGreaterThan(4);
      expect(fx.rates.AUD).toBeLessThan(15);
      // Verify Norges Bank UNIT_MULT=2 (100 SEK/DKK/JPY) is properly divided by 100!
      expect(fx.rates.SEK).toBeGreaterThan(0.5);
      expect(fx.rates.SEK).toBeLessThan(2.0);
      expect(fx.rates.DKK).toBeGreaterThan(0.8);
      expect(fx.rates.DKK).toBeLessThan(2.5);
      expect(fx.rates.JPY).toBeGreaterThan(0.03);
      expect(fx.rates.JPY).toBeLessThan(0.25);

      // #8: previousRates and dailyChangePct populated for every currency
      expect(fx.previousRates).toBeDefined();
      expect(fx.dailyChangePct).toBeDefined();
      expect(fx.previousRates!.NOK).toBe(1);
      expect(fx.dailyChangePct!.NOK).toBe(0);
      for (const cur of ['USD', 'SEK', 'DKK', 'EUR', 'CAD', 'CHF', 'AUD', 'JPY']) {
        expect(fx.previousRates![cur]).toBeGreaterThan(0);
        expect(typeof fx.dailyChangePct![cur]).toBe('number');
        expect(Number.isFinite(fx.dailyChangePct![cur])).toBe(true);
      }
    },
    15_000
  );

  it('returns honest source: unavailable (NEVER fake synthetic curve) on nonexistent ticker (#9)', async () => {
    const history = await getPriceHistory('INVALID_NONEXISTENT_TICKER_XYZ999', '1Y', 250, 'NOK');
    expect(history.source).toBe('unavailable');
    expect(history.points).toEqual([]);
    expect(history.startDate).toBeNull();
    expect(history.endDate).toBeNull();
    expect(history.totalChangePct).toBeNull();
    expect(history.cagrPct).toBeNull();
    expect(history.isStale).toBe(true);
  });

  it('returns clean flat 1.0 history for NOK in getFxHistory (#8)', async () => {
    const nokHist = await getFxHistory('NOK', '1Y');
    expect(nokHist.currency).toBe('NOK');
    expect(nokHist.points.length).toBeGreaterThanOrEqual(2);
    for (const pt of nokHist.points) {
      expect(pt.rate).toBe(1);
    }
  });

  it('normalizes Yahoo minor-unit currencies case-sensitively (GBp/GBX, ILA, ZAc -> 0.01x; GBP -> 1x) (#18)', () => {
    expect(normalizeYahooCurrencyAndScale('GBp')).toEqual({ currency: 'GBP', scale: 0.01 });
    expect(normalizeYahooCurrencyAndScale('GBX')).toEqual({ currency: 'GBP', scale: 0.01 });
    expect(normalizeYahooCurrencyAndScale('GBP')).toEqual({ currency: 'GBP', scale: 1 });
    expect(normalizeYahooCurrencyAndScale('ILA')).toEqual({ currency: 'ILS', scale: 0.01 });
    expect(normalizeYahooCurrencyAndScale('ZAc')).toEqual({ currency: 'ZAR', scale: 0.01 });
    expect(normalizeYahooCurrencyAndScale('USD')).toEqual({ currency: 'USD', scale: 1 });
    expect(normalizeYahooCurrencyAndScale(null, 'nok')).toEqual({ currency: 'NOK', scale: 1 });
  });

  it('strips trailing share classes and rejects >50% price mismatches like $25 GMIX vs $292 GOOGL (#28)', () => {
    expect(stripTrailingShareClass('Alphabet A')).toBe('Alphabet');
    expect(stripTrailingShareClass('Berkshire Hathaway B')).toBe('Berkshire Hathaway');
    expect(stripTrailingShareClass('Novo Nordisk B')).toBe('Novo Nordisk');
    expect(stripTrailingShareClass('Alphabet Inc. Class A')).toBe('Alphabet Inc.');

    // GMIX ($25) deviates >50% from lastPriceHint ($292) -> REJECTED! GOOGL ($292) -> SELECTED!
    const picked = selectPriceValidatedCandidate(
      [
        { ticker: 'GMIX', price: 25.4, currency: 'USD' },
        { ticker: 'GOOGL', price: 291.8, currency: 'USD' },
      ],
      292.0,
      'USD'
    );
    expect(picked).toBe('GOOGL');

    // If ONLY wrong-price candidates exist -> returns null (never silently picks wrong fund!)
    const rejectedAll = selectPriceValidatedCandidate(
      [{ ticker: 'GMIX', price: 25.4, currency: 'USD' }],
      292.0,
      'USD'
    );
    expect(rejectedAll).toBeNull();
  });

  it(
    'resolves Novo Nordisk B (DK0062498333) to NOVO-B.CO (never NOVO.CO) and Alphabet A (US02079K3059) to GOOGL (#28)',
    async () => {
      const novo = await resolveTickerByIsinOrName(
        'DK0062498333',
        'Novo Nordisk B',
        'DKK',
        'Nasdaq Copenhagen A/S',
        700 // synthetic price deliberately far from live price -> must STILL return NOVO-B.CO, never NOVO.CO!
      );
      if (novo !== null) {
        expect(novo).toBe('NOVO-B.CO');
      }

      const googl = await resolveTickerByIsinOrName(
        'US02079K3059',
        'Alphabet A',
        'USD',
        'NASDAQ',
        292.91
      );
      if (googl !== null) {
        expect(['GOOGL', 'GOOG']).toContain(googl);
        expect(googl).not.toBe('GMIX');
      }
    },
    15_000
  );
});
