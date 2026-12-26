import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  addCompany,
  appendTransaction,
  ConflictError,
  listCompanyTickers,
  listQuarterNotes,
  readAccounts,
  readAllCompanies,
  readBriefs,
  readCompany,
  readQuartersMetrics,
  readThesis,
  readTransactions,
  readValuation,
  saveNewsNote,
  upsertQuarter,
  writeAccounts,
  writeThesis,
  writeValuation,
} from '../storage';

const createdDirs: string[] = [];

async function makeTempPortfolio(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'aksjeoversikt-storage-'));
  createdDirs.push(dir);
  await fs.mkdir(path.join(dir, 'companies'), { recursive: true });
  await fs.mkdir(path.join(dir, 'briefs'), { recursive: true });
  return dir;
}

afterEach(async () => {
  while (createdDirs.length > 0) {
    const dir = createdDirs.pop();
    if (dir) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
});

describe('demo-data schema validation', () => {
  const demoDir = path.resolve(process.cwd(), 'demo-data');

  it('loads and validates every file in demo-data/ without errors', async () => {
    const accounts = await readAccounts(demoDir);
    expect(accounts.length).toBe(4);
    expect(accounts.filter((a) => a.category === 'savings').length).toBe(2);

    const transactions = await readTransactions(demoDir);
    expect(transactions.length).toBe(10);

    const tickers = await listCompanyTickers(demoDir);
    expect(tickers).toEqual(['EQNR.OL', 'EVO.ST', 'KOG.OL', 'MSFT']);

    const companies = await readAllCompanies(demoDir);
    expect(companies.length).toBe(4);

    for (const ticker of tickers) {
      const thesis = await readThesis(ticker, demoDir);
      expect(thesis).not.toBeNull();
      expect(thesis!.frontmatter.ticker).toBe(ticker);
      expect(thesis!.sections.coreThesis.length).toBeGreaterThan(20);
      expect(thesis!.sections.decisionLog.length).toBeGreaterThanOrEqual(1);

      const valuation = await readValuation(ticker, demoDir);
      expect(valuation).not.toBeNull();
      expect(valuation!.ticker).toBe(ticker);

      const quarters = await readQuartersMetrics(ticker, demoDir);
      expect(quarters).not.toBeNull();
      expect(quarters!.quarters.length).toBe(4);
    }

    const eqnrNotes = await listQuarterNotes('EQNR.OL', demoDir);
    expect(eqnrNotes['2026-Q3']).toBeDefined();
    expect(eqnrNotes['2026-Q3'].frontmatter.thesis_impact).toBe('Styrket');

    const briefs = await readBriefs(demoDir);
    expect(briefs.length).toBeGreaterThanOrEqual(1);
    expect(briefs[0].frontmatter.tickers).toContain('EQNR.OL');
  });
});

describe('storage round-trip & side effects', () => {
  it('supports addCompany, duplicate rejection, thesis/valuation/quarters round-trip', async () => {
    const dir = await makeTempPortfolio();

    const bundle = await addCompany(
      {
        ticker: 'dnb.ol',
        name: 'DNB Bank ASA',
        exchange: 'OSE',
        currency: 'NOK',
        sector: 'Finans',
        country: 'Norge',
        status: 'watchlist',
        conviction: 'Høy',
        target_weight_pct: 15,
        current_price: 225.5,
        baseline: {
          eps: 24.5,
          fcf_per_share: 22.0,
          revenue_per_share: 58.0,
          net_debt_per_share: 0,
          shares_millions: 1500,
        },
      },
      dir
    );

    expect(bundle.company.ticker).toBe('DNB.OL');
    expect(bundle.company.newsweb_issuer).toBe('DNB');

    // Duplicate company must throw ConflictError
    await expect(
      addCompany(
        {
          ticker: 'DNB.OL',
          name: 'DNB Bank ASA',
          exchange: 'OSE',
          currency: 'NOK',
          sector: 'Finans',
          country: 'Norge',
          status: 'watchlist',
        },
        dir
      )
    ).rejects.toBeInstanceOf(ConflictError);

    // Round-trip company, thesis, valuation
    const readBackCompany = await readCompany('DNB.OL', dir);
    expect(readBackCompany?.name).toBe('DNB Bank ASA');

    const updatedThesis = await writeThesis(
      'DNB.OL',
      {
        ...bundle.thesis.frontmatter,
        conviction: 'Middels',
        target_weight_pct: 12,
        last_updated: '2026-12-26',
      },
      `${bundle.thesis.content}\n\nEkstra notat.`,
      dir
    );
    expect(updatedThesis.frontmatter.conviction).toBe('Middels');
    expect((await readThesis('DNB.OL', dir))?.content).toContain('Ekstra notat.');

    const updatedVal = await writeValuation(
      {
        ...bundle.valuation,
        active_model: 'dcf',
        buy_below: 210,
      },
      dir
    );
    expect(updatedVal.active_model).toBe('dcf');
    expect((await readValuation('DNB.OL', dir))?.buy_below).toBe(210);

    // Quarter upsert + reviewed toggle + note persistence
    const qRes = await upsertQuarter(
      'DNB.OL',
      {
        period: '2026-Q3',
        date: '2026-10-22',
        revenue: 21400,
        yoy_growth_pct: 6.2,
        operating_margin_pct: 48.0,
        eps: 6.45,
        fcf: 9100,
        reviewed: false,
        thesis_impact: 'Styrket',
        kpis: { cet1_pct: 18.8 },
        noteContent: '# DNB.OL – Q3 2026\n\nSterk netto renteinntekt.',
        pdf_url: 'https://ir.dnb.no/q3',
      },
      dir
    );
    expect(qRes.metrics.quarters).toHaveLength(1);
    expect(qRes.note?.frontmatter.pdf_url).toBe('https://ir.dnb.no/q3');

    const toggled = await upsertQuarter('DNB.OL', { period: '2026-Q3', reviewed: true }, dir);
    expect(toggled.metrics.quarters[0].reviewed).toBe(true);
    expect(toggled.metrics.quarters[0].eps).toBe(6.45);
  });

  it('auto-appends equity transaction rationale to top of ## Beslutningslogg and updates cash on deposit/withdrawal', async () => {
    const dir = await makeTempPortfolio();

    await writeAccounts(
      [
        {
          id: 'nordnet-ask',
          name: 'Nordnet ASK',
          provider: 'Nordnet',
          type: 'ASK',
          category: 'investment',
          currency: 'NOK',
          cash: 10000,
        },
        {
          id: 'bsu',
          name: 'BSU',
          provider: 'SpareBank 1',
          type: 'BSU',
          category: 'savings',
          currency: 'NOK',
          cash: 50000,
          interest_rate_pct: 6.45,
        },
      ],
      dir
    );

    await addCompany(
      {
        ticker: 'EQNR.OL',
        name: 'Equinor ASA',
        exchange: 'OSE',
        currency: 'NOK',
        sector: 'Energi',
        country: 'Norge',
        status: 'portfolio',
      },
      dir
    );

    // 1. Buy with rationale -> appends to thesis.md
    const buyRes = await appendTransaction(
      {
        date: '2026-12-26',
        account_id: 'nordnet-ask',
        ticker: 'EQNR.OL',
        type: 'buy',
        shares: 25,
        price: 262.5,
        currency: 'NOK',
        fx_rate: 1,
        fee: 49,
        note: 'Kjøpte på tilbakefall under 265 NOK trigger',
      },
      dir
    );

    expect(buyRes.thesisUpdated).toBe(true);
    const thesis = await readThesis('EQNR.OL', dir);
    expect(thesis!.sections.decisionLog[0].date).toBe('2026-12-26');
    expect(thesis!.sections.decisionLog[0].action).toBe('Kjøp');
    expect(thesis!.sections.decisionLog[0].note).toContain('265 NOK trigger');
    expect(thesis!.frontmatter.last_updated).toBe('2026-12-26');

    // 2. Deposit into BSU -> updates cash in accounts.yaml
    const depRes = await appendTransaction(
      {
        date: '2026-12-26',
        account_id: 'bsu',
        ticker: 'CASH',
        type: 'deposit',
        shares: 1,
        price: 27500,
        currency: 'NOK',
        fx_rate: 1,
        fee: 0,
        note: 'Årlig BSU-innskudd',
      },
      dir
    );
    expect(depRes.accountCashUpdated).toBe(true);
    expect(depRes.thesisUpdated).toBe(false);

    const updatedAccounts = await readAccounts(dir);
    expect(updatedAccounts.find((a) => a.id === 'bsu')?.cash).toBe(77500);

    // 3. saveNewsNote -> appends under ## Nyhetsnotater
    const newsRes = await saveNewsNote(
      {
        ticker: 'EQNR.OL',
        title: 'Nytt tilbakekjøpsprogram annonsert',
        date: '2026-12-26',
        source: 'NewsWeb',
        url: 'https://newsweb.oslobors.no/message/123',
        summary: 'Styrker kapitaldistribusjonen inn i 2027.',
      },
      dir
    );
    expect(newsRes.appendedLine).toContain('Nytt tilbakekjøpsprogram annonsert');
    expect(newsRes.thesis.sections.newsNotes.length).toBe(1);
    expect(newsRes.thesis.content).toContain('## Nyhetsnotater');
  });
});
