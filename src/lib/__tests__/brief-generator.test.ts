import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  filterHighSignalNews,
  generateWeeklyAiBrief,
  getIsoWeekInfo,
} from '../brief-generator';
import { isNewsItemRelevantToCompany } from '../market-data';
import { addCompany, readBriefs } from '../storage';
import type { NewsItem } from '../types';

const createdDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'aksjeoversikt-brief-'));
  createdDirs.push(dir);
  await fs.mkdir(path.join(dir, 'companies'), { recursive: true });
  await fs.mkdir(path.join(dir, 'briefs'), { recursive: true });
  return dir;
}

afterEach(async () => {
  while (createdDirs.length > 0) {
    const dir = createdDirs.pop();
    if (dir) await fs.rm(dir, { recursive: true, force: true });
  }
});

describe('weekly high-signal brief generator (#26)', () => {
  it('computes exact ISO week info (YYYY-Www and filename)', () => {
    expect(getIsoWeekInfo(new Date('2026-12-26T12:00:00Z'))).toEqual({
      year: 2026,
      week: 52,
      weekKey: '2026-W52',
      filename: '2026-W52.md',
    });

    expect(getIsoWeekInfo(new Date('2026-01-01T12:00:00Z'))).toEqual({
      year: 2026,
      week: 1,
      weekKey: '2026-W01',
      filename: '2026-W01.md',
    });
  });

  it('filters out clickbait/AI-slop and prioritizes regulatory filings, insider trades & fundamental signals', () => {
    const sampleItems: NewsItem[] = [
      {
        id: 'slop-1',
        ticker: 'MSFT',
        companyName: 'Microsoft',
        companyStatus: 'portfolio',
        title: '3 Stocks to Buy Now Before Wall Street Analysts Raise Their Price Target',
        summary: 'Motley Fool top picks for 2027.',
        url: 'https://example.com/slop-1',
        source: 'Motley Fool',
        category: 'news',
        publishedAt: '2026-12-25T10:00:00Z',
      },
      {
        id: 'slop-2',
        ticker: 'GOOGL',
        companyName: 'Alphabet',
        companyStatus: 'portfolio',
        title: 'Why Alphabet Stock Is Moving Today — Should You Buy?',
        summary: 'Jim Cramer weighs in on what happens if you invested $1,000.',
        url: 'https://example.com/slop-2',
        source: 'Zacks',
        category: 'news',
        publishedAt: '2026-12-25T12:00:00Z',
      },
      {
        id: 'slop-3',
        ticker: 'MO',
        companyName: 'Altria',
        companyStatus: 'portfolio',
        title: "Altria or Starbucks: I Can Only Pick One Dividend Stock for the Next 20 Years. Here's Mine",
        summary: 'Comparing two dividend stocks.',
        url: 'https://example.com/slop-3',
        source: 'Yahoo Finance RSS',
        category: 'regulatory', // Even if misclassified upstream, anti-slop MUST reject it!
        publishedAt: '2026-12-25T12:00:00Z',
      },
      {
        id: 'slop-4',
        ticker: 'MO',
        companyName: 'Altria',
        companyStatus: 'portfolio',
        title: 'Meet 5 of the Highest-Yielding Dividend Kings (and My Top Buy Before 2027)',
        summary: 'High-yield listicle.',
        url: 'https://example.com/slop-4',
        source: 'Yahoo Finance RSS',
        category: 'regulatory',
        publishedAt: '2026-12-25T12:00:00Z',
      },
      {
        id: 'slop-5',
        ticker: 'MCD',
        companyName: 'McDonald’s',
        companyStatus: 'portfolio',
        title: "Here's How Much McDonald's Stock You Would Need to Collect $1,200 in Dividends in 2027",
        summary: 'Dividend math clickbait.',
        url: 'https://example.com/slop-5',
        source: 'Yahoo Finance RSS',
        category: 'news',
        publishedAt: '2026-12-25T12:00:00Z',
      },
      {
        id: 'slop-6',
        ticker: 'MO',
        companyName: 'Altria',
        companyStatus: 'portfolio',
        title: 'A 72-Year-Old With $750,000 in Altria Collects $3,592 a Month in Dividends.',
        summary: 'Retiree story.',
        url: 'https://example.com/slop-6',
        source: 'Yahoo Finance RSS',
        category: 'news',
        publishedAt: '2026-12-25T12:00:00Z',
      },
      {
        id: 'sig-reg',
        ticker: 'EQNR.OL',
        companyName: 'Equinor ASA',
        companyStatus: 'portfolio',
        title: 'Mandatory notification of trade – Share buyback tranche completed',
        summary: 'Equinor repurchased shares under the 2026 capital distribution program.',
        url: 'https://newsweb.oslobors.no/1',
        source: 'NewsWeb',
        category: 'regulatory',
        publishedAt: '2026-12-24T08:00:00Z',
      },
      {
        id: 'sig-ins',
        ticker: 'BOUV.OL',
        companyName: 'Bouvet ASA',
        companyStatus: 'portfolio',
        title: 'Primary insider purchase by CFO',
        summary: 'CFO purchased 2,000 shares.',
        url: 'https://newsweb.oslobors.no/2',
        source: 'NewsWeb',
        category: 'insider',
        publishedAt: '2026-12-25T09:00:00Z',
      },
      {
        id: 'sig-fund',
        ticker: 'MSFT',
        companyName: 'Microsoft',
        companyStatus: 'portfolio',
        title: 'Microsoft announces Q2 quarterly earnings guidance update and dividend increase',
        summary: 'Cloud operating margin guidance raised for FY27.',
        url: 'https://example.com/msft-q2',
        source: 'Reuters',
        category: 'news',
        publishedAt: '2026-12-26T07:00:00Z',
      },
    ];

    const filtered = filterHighSignalNews(sampleItems);
    expect(filtered.map((i) => i.id)).toEqual(['sig-reg', 'sig-ins', 'sig-fund']);
    expect(filtered.some((i) => i.id.startsWith('slop-'))).toBe(false);
  });

  it('writes briefs/YYYY-Www.md atomically with valid frontmatter and keyless fallback', async () => {
    const dir = await makeTempDir();
    const prevKey = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;

    try {
      await addCompany(
        {
          ticker: 'EQNR.OL',
          name: 'Equinor ASA',
          exchange: 'OSE',
          currency: 'NOK',
          sector: 'Energi',
          country: 'Norge',
          status: 'portfolio',
          next_earnings_date: '2027-01-10',
        },
        dir
      );

      const res = await generateWeeklyAiBrief(dir, {
        referenceDate: new Date('2026-12-26T12:00:00Z'),
        newsOverride: [
          {
            id: 'r1',
            ticker: 'EQNR.OL',
            companyName: 'Equinor ASA',
            companyStatus: 'portfolio',
            title: 'Equinor approves Q4 buyback and dividend proposal',
            summary: 'Capital allocation maintained for 2027.',
            url: 'https://newsweb.oslobors.no/99',
            source: 'NewsWeb',
            category: 'regulatory',
            publishedAt: '2026-12-24T09:00:00Z',
          },
          {
            id: 'slop-x',
            ticker: 'EQNR.OL',
            companyName: 'Equinor ASA',
            companyStatus: 'portfolio',
            title: '3 Dividend Stocks to Buy Right Now',
            summary: 'Motley Fool pick.',
            url: 'https://example.com/slop',
            source: 'Motley Fool',
            category: 'news',
            publishedAt: '2026-12-25T09:00:00Z',
          },
        ],
      });

      expect(res.filename).toBe('2026-W52.md');
      expect(res.usedAi).toBe(false);
      expect(res.signalCount).toBe(1);
      expect(res.brief.frontmatter.tickers).toContain('EQNR.OL');
      expect(res.brief.content).toContain('Equinor approves Q4 buyback');
      expect(res.brief.content).toContain('2027-01-10');
      expect(res.brief.content).not.toContain('Motley Fool');

      const briefsOnDisk = await readBriefs(dir);
      expect(briefsOnDisk).toHaveLength(1);
      expect(briefsOnDisk[0].filename).toBe('2026-W52.md');
      expect(briefsOnDisk[0].frontmatter.date).toBe('2026-12-26');
    } finally {
      if (prevKey !== undefined) {
        process.env.GEMINI_API_KEY = prevKey;
      }
    }
  });

  it('filters out off-topic peer-ticker Yahoo RSS articles such as HIMS under NOVO-B.CO (v1.5)', () => {
    const novoCompany = {
      ticker: 'NOVO-B.CO',
      name: 'Novo Nordisk A/S',
      newsweb_issuer: null,
    };

    const offTopicHims: NewsItem = {
      id: 'rss-hims',
      ticker: 'NOVO-B.CO',
      companyName: 'Novo Nordisk A/S',
      companyStatus: 'portfolio',
      title: 'What HIMS Stock Needs to Rebound in 2027 After Q4 Earnings Guidance',
      summary: 'Hims & Hers Health faces compounding competition in telehealth.',
      url: 'https://example.com/hims',
      source: 'Yahoo Finance RSS',
      category: 'news',
      publishedAt: '2026-12-26T10:00:00Z',
    };

    const onTopicNovo: NewsItem = {
      id: 'rss-novo',
      ticker: 'NOVO-B.CO',
      companyName: 'Novo Nordisk A/S',
      companyStatus: 'portfolio',
      title: 'Novo Nordisk receives FDA approval for next-generation oral GLP-1 therapy',
      summary: 'NVO expanded its metabolic portfolio following phase 3 results.',
      url: 'https://example.com/novo',
      source: 'Yahoo Finance RSS',
      category: 'news',
      publishedAt: '2026-12-26T11:00:00Z',
    };

    const newswebBouv: NewsItem = {
      id: 'nw-bouv',
      ticker: 'BOUV.OL',
      companyName: 'Bouvet ASA',
      companyStatus: 'portfolio',
      title: 'Mandatory notification of trade',
      summary: 'Oslo Børs / NewsWeb',
      url: 'https://newsweb.oslobors.no/1',
      source: 'NewsWeb (Oslo Børs)',
      category: 'insider',
      publishedAt: '2026-12-26T12:00:00Z',
    };

    expect(isNewsItemRelevantToCompany(offTopicHims, novoCompany)).toBe(false);
    expect(isNewsItemRelevantToCompany(onTopicNovo, novoCompany)).toBe(true);
    expect(
      isNewsItemRelevantToCompany(newswebBouv, {
        ticker: 'BOUV.OL',
        name: 'Bouvet ASA',
        newsweb_issuer: 'BOUV',
      })
    ).toBe(true);

    const filtered = filterHighSignalNews([offTopicHims, onTopicNovo, newswebBouv], [
      novoCompany,
      { ticker: 'BOUV.OL', name: 'Bouvet ASA', newsweb_issuer: 'BOUV' },
    ]);
    expect(filtered.map((i) => i.id)).toEqual(['nw-bouv', 'rss-novo']);
  });
});
