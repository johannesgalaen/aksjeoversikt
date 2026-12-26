import { describe, expect, it } from 'vitest';
import {
  cleanHtmlText,
  generateSyntheticHistory,
  getFxRatesToNok,
  getQuote,
  truncateOnWordBoundary,
} from '../market-data';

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

  it('returns valid NOK-based FX rates with realistic SEK/DKK per-1-unit scaling', async () => {
    const fx = await getFxRatesToNok(['USD', 'SEK', 'DKK', 'EUR']);
    expect(fx.base).toBe('NOK');
    expect(fx.rates.NOK).toBe(1);
    expect(fx.rates.USD).toBeGreaterThan(5);
    expect(fx.rates.USD).toBeLessThan(20);
    // Verify Norges Bank UNIT_MULT=2 (100 SEK/DKK) is properly divided by 100!
    expect(fx.rates.SEK).toBeGreaterThan(0.5);
    expect(fx.rates.SEK).toBeLessThan(2.0);
    expect(fx.rates.DKK).toBeGreaterThan(0.8);
    expect(fx.rates.DKK).toBeLessThan(2.5);
  });
});
