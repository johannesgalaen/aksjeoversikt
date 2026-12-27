import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { computeSavingsAccountMetrics } from '../savings';
import {
  addCompany,
  appendTransaction,
  appendValuationHistoryEntry,
  ConflictError,
  createAccount,
  deleteAccount,
  deleteCompany,
  deleteTransactionsByIds,
  listCompanyTickers,
  listQuarterNotes,
  NotFoundError,
  readAccounts,
  readAllCompanies,
  readBriefs,
  readCompany,
  readDividendsConfig,
  readQuartersMetrics,
  readThesis,
  readTransactions,
  readValuation,
  readValuationHistory,
  removeOpeningBalancesForAccountTicker,
  renameCompanyTicker,
  saveNewsNote,
  updateAccount,
  upsertQuarter,
  writeAccounts,
  writeThesis,
  writeTransactions,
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
    expect(transactions.length).toBeGreaterThanOrEqual(10);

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
    expect(thesis!.frontmatter.last_updated >= '2026-12-26').toBe(true);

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

  it('preserves 4-decimal prices in transactions.csv, seeds new companies with is_evaluated: false + asset_type (#10/#13)', async () => {
    const dir = await makeTempPortfolio();

    const fundBundle = await addCompany(
      {
        ticker: '0P0001K6NJ.IR',
        name: 'Nordnet Global Indeks',
        exchange: 'ISE',
        currency: 'NOK',
        sector: 'Indeksfond',
        country: 'Global',
        status: 'portfolio',
        asset_type: 'index_fund',
        current_price: 142.3875,
      },
      dir
    );

    expect(fundBundle.company.asset_type).toBe('index_fund');
    expect(fundBundle.valuation.is_evaluated).toBe(false);
    expect(fundBundle.valuation.buy_below).toBeNull();
    expect(fundBundle.valuation.sell_above).toBeNull();

    await writeTransactions(
      [
        {
          date: '2026-12-26',
          account_id: 'nordnet-ask',
          ticker: '0P0001K6NJ.IR',
          type: 'opening_balance',
          shares: 12.3456,
          price: 142.3875,
          currency: 'NOK',
          fx_rate: 1,
          fee: 0,
          note: '4-desimal fond GAV',
        },
        {
          date: '2026-12-26',
          account_id: 'nordnet-ask',
          ticker: 'EQNR.OL',
          type: 'buy',
          shares: 10,
          price: 278.5,
          currency: 'NOK',
          fx_rate: 1,
          fee: 49,
          note: '',
        },
      ],
      dir
    );

    const rawCsv = await fs.readFile(path.join(dir, 'transactions.csv'), 'utf8');
    expect(rawCsv).toContain('142.3875');
    expect(rawCsv).toContain('278.50');

    const roundTripped = await readTransactions(dir);
    expect(roundTripped[0].price).toBeCloseTo(142.3875, 4);
    expect(roundTripped[0].shares).toBeCloseTo(12.3456, 4);
    expect(roundTripped[1].price).toBeCloseTo(278.5, 4);
  });

  it('supports atomic renameCompanyTicker across all files + transactions and deleteCompany with optional transaction cascade (#11)', async () => {
    const dir = await makeTempPortfolio();

    const bundle = await addCompany(
      {
        ticker: 'ACME.ST',
        name: 'Acme Global Inc.',
        exchange: 'STO',
        currency: 'USD',
        sector: 'Industri',
        country: 'USA',
        status: 'portfolio',
        current_price: 125,
      },
      dir
    );

    await addCompany(
      {
        ticker: 'EXISTING',
        name: 'Existing Corp.',
        exchange: 'NYSE',
        currency: 'USD',
        sector: 'Teknologi',
        country: 'USA',
        status: 'watchlist',
      },
      dir
    );

    await upsertQuarter(
      'ACME.ST',
      {
        period: '2026-Q3',
        date: '2026-10-20',
        revenue: 1000,
        yoy_growth_pct: 8,
        operating_margin_pct: 20,
        eps: 2.5,
        fcf: 200,
        reviewed: true,
        thesis_impact: 'Uendret',
        kpis: {},
        noteContent: '# ACME.ST Q3',
      },
      dir
    );

    await appendValuationHistoryEntry(
      'ACME.ST',
      {
        id: 'snap-acme-1',
        date: '2026-12-26',
        comment: 'Første verdsettelse',
        active_model: 'driver',
        price_at_save: 125,
        weighted_cagr_pct: 12,
        bear_cagr_pct: 6,
        base_cagr_pct: 12,
        bull_cagr_pct: 18,
        dcf_intrinsic_value: 140,
        margin_of_safety_pct: 10,
        snapshot: bundle.valuation,
      },
      dir
    );

    await writeTransactions(
      [
        {
          date: '2026-12-01',
          account_id: 'nordnet-af',
          ticker: 'ACME.ST',
          type: 'opening_balance',
          shares: 15,
          price: 110.25,
          currency: 'USD',
          fx_rate: 10.5,
          fee: 0,
          note: '',
        },
        {
          date: '2026-12-01',
          account_id: 'nordnet-af',
          ticker: 'EXISTING',
          type: 'buy',
          shares: 5,
          price: 50,
          currency: 'USD',
          fx_rate: 10.5,
          fee: 29,
          note: '',
        },
      ],
      dir
    );

    // Collision with existing ticker throws ConflictError
    await expect(renameCompanyTicker('ACME.ST', 'EXISTING', dir)).rejects.toBeInstanceOf(
      ConflictError
    );

    // Atomic rename ACME.ST -> ACME updates every YAML/MD file and transactions.csv
    const renamed = await renameCompanyTicker('ACME.ST', 'ACME', dir);
    expect(renamed.oldTicker).toBe('ACME.ST');
    expect(renamed.newTicker).toBe('ACME');
    expect(renamed.updatedTransactionsCount).toBe(1);

    expect(await readCompany('ACME.ST', dir)).toBeNull();
    expect((await readCompany('ACME', dir))?.ticker).toBe('ACME');
    expect((await readThesis('ACME', dir))?.frontmatter.ticker).toBe('ACME');
    expect((await readValuation('ACME', dir))?.ticker).toBe('ACME');
    const renamedValHist = await readValuationHistory('ACME', dir);
    expect(renamedValHist).toHaveLength(1);
    expect(renamedValHist[0].snapshot.ticker).toBe('ACME');
    expect((await readDividendsConfig('ACME', dir))?.ticker).toBe('ACME');
    expect((await readQuartersMetrics('ACME', dir))?.ticker).toBe('ACME');
    expect((await listQuarterNotes('ACME', dir))['2026-Q3'].frontmatter.ticker).toBe('ACME');

    const txsAfterRename = await readTransactions(dir);
    expect(txsAfterRename.filter((t) => t.ticker === 'ACME')).toHaveLength(1);
    expect(txsAfterRename.filter((t) => t.ticker === 'ACME.ST')).toHaveLength(0);

    // deleteCompany with deleteTransactions: false preserves transactions
    const delKeep = await deleteCompany('EXISTING', { deleteTransactions: false }, dir);
    expect(delKeep.deletedTicker).toBe('EXISTING');
    expect(delKeep.deletedTransactionsCount).toBe(0);
    expect(await readCompany('EXISTING', dir)).toBeNull();
    expect((await readTransactions(dir)).some((t) => t.ticker === 'EXISTING')).toBe(true);

    // deleteCompany with deleteTransactions: true removes directory and matching transactions
    const delCascade = await deleteCompany('ACME', { deleteTransactions: true }, dir);
    expect(delCascade.deletedTicker).toBe('ACME');
    expect(delCascade.deletedTransactionsCount).toBe(1);
    expect(await readCompany('ACME', dir)).toBeNull();
    expect((await readTransactions(dir)).some((t) => t.ticker === 'ACME')).toBe(false);

    // Deleting non-existent ticker throws NotFoundError
    await expect(deleteCompany('NOPE', {}, dir)).rejects.toBeInstanceOf(NotFoundError);
  });

  it('supports Account CRUD (#17), idempotent opening_balance replacement (#18), and transaction deletion with savings cash recalc (#19)', async () => {
    const dir = await makeTempPortfolio();

    // 1. createAccount for savings (BSU) with initial_balance -> 100% reconciled from second 1 (zero double-counting!)
    const createdBsu = await createAccount(
      {
        name: 'BSU SpareBank 1',
        provider: 'SpareBank 1',
        type: 'BSU',
        category: 'savings',
        currency: 'NOK',
        initial_balance: 75_000,
        opening_date: '2026-01-10',
        interest_rate_pct: 6.45,
      },
      dir
    );

    expect(createdBsu.account.id).toBe('bsu-sparebank-1');
    expect(createdBsu.account.cash).toBe(75_000);
    expect(createdBsu.account.rate_history).toEqual([
      { effective_date: '2026-01-10', rate_pct: 6.45, note: 'Opprettet konto' },
    ]);
    expect(createdBsu.transaction?.type).toBe('opening_balance');
    expect(createdBsu.transaction?.price).toBe(75_000);

    // Verify 0 balance mismatch ("Avstemt mot logg") on brand-new savings account
    const txsAfterCreate = await readTransactions(dir);
    const bsuMetrics = computeSavingsAccountMetrics(
      createdBsu.account,
      txsAfterCreate,
      { base: 'NOK', rates: { NOK: 1 }, updatedAt: '2026-01-10', source: 'live', isStale: false },
      new Date('2026-01-10T12:00:00Z')
    );
    expect(bsuMetrics.calculatedBalanceNok).toBe(75_000);
    expect(bsuMetrics.balanceMismatchNok).toBe(0);
    expect(bsuMetrics.healthIssues).toHaveLength(0);

    // Duplicate account slug -> 409 ConflictError
    await expect(
      createAccount(
        {
          name: 'BSU SpareBank 1',
          provider: 'SpareBank 1',
          type: 'BSU',
          category: 'savings',
        },
        dir
      )
    ).rejects.toBeInstanceOf(ConflictError);

    // updateAccount updates metadata cleanly
    const updatedBsu = await updateAccount(
      createdBsu.account.id,
      { name: 'BSU Hovedkonto', provider: 'DNB' },
      dir
    );
    expect(updatedBsu.name).toBe('BSU Hovedkonto');
    expect(updatedBsu.provider).toBe('DNB');

    // Add a deposit (+15,000 -> cash 90,000) and a withdrawal (-5,000 -> cash 85,000)
    const dep = await appendTransaction(
      {
        date: '2026-02-01',
        account_id: createdBsu.account.id,
        ticker: 'CASH',
        type: 'deposit',
        shares: 1,
        price: 15_000,
        currency: 'NOK',
        fx_rate: 1,
        fee: 0,
        note: 'Månedlig BSU',
      },
      dir
    );
    const wdr = await appendTransaction(
      {
        date: '2026-03-01',
        account_id: createdBsu.account.id,
        ticker: 'CASH',
        type: 'withdrawal',
        shares: 1,
        price: 5_000,
        currency: 'NOK',
        fx_rate: 1,
        fee: 0,
        note: 'Feiluttak',
      },
      dir
    );
    expect((await readAccounts(dir)).find((a) => a.id === createdBsu.account.id)?.cash).toBe(85_000);

    // 2. deleteTransactionsByIds (#19): single delete of withdrawal -> recalculates savings cash back to 90,000!
    const singleDel = await deleteTransactionsByIds([wdr.transaction.id], dir);
    expect(singleDel.deletedCount).toBe(1);
    expect((await readAccounts(dir)).find((a) => a.id === createdBsu.account.id)?.cash).toBe(90_000);

    // Batch delete of deposit -> recalculates savings cash back to 75,000!
    const batchDel = await deleteTransactionsByIds([dep.transaction.id], dir);
    expect(batchDel.deletedCount).toBe(1);
    expect((await readAccounts(dir)).find((a) => a.id === createdBsu.account.id)?.cash).toBe(75_000);

    // Deleting unknown transaction ID throws NotFoundError
    await expect(deleteTransactionsByIds(['nonexistent#1'], dir)).rejects.toBeInstanceOf(
      NotFoundError
    );

    // 3. deleteAccount (#17): without force throws 409 because opening_balance transaction exists
    await expect(deleteAccount(createdBsu.account.id, { force: false }, dir)).rejects.toBeInstanceOf(
      ConflictError
    );
    // With force: true -> deletes account AND atomically removes its transactions
    const forcedDel = await deleteAccount(createdBsu.account.id, { force: true }, dir);
    expect(forcedDel.deletedId).toBe(createdBsu.account.id);
    expect(forcedDel.deletedTransactionsCount).toBe(1);
    expect(await readAccounts(dir)).toHaveLength(0);
    expect(await readTransactions(dir)).toHaveLength(0);

    // 4. Idempotent opening_balance replacement (#18)
    await createAccount(
      { name: 'Nordnet ASK', provider: 'Nordnet', type: 'ASK', category: 'investment' },
      dir
    );
    await appendTransaction(
      {
        date: '2026-12-01',
        account_id: 'nordnet-ask',
        ticker: 'EQNR.OL',
        type: 'opening_balance',
        shares: 100,
        price: 260,
        currency: 'NOK',
        fx_rate: 1,
        fee: 0,
        note: '',
      },
      dir
    );
    const removed = await removeOpeningBalancesForAccountTicker('nordnet-ask', 'EQNR.OL', dir);
    expect(removed).toBe(1);
    await appendTransaction(
      {
        date: '2026-12-26',
        account_id: 'nordnet-ask',
        ticker: 'EQNR.OL',
        type: 'opening_balance',
        shares: 120,
        price: 265,
        currency: 'NOK',
        fx_rate: 1,
        fee: 0,
        note: '',
      },
      dir
    );
    const finalTxs = await readTransactions(dir);
    expect(finalTxs.filter((t) => t.ticker === 'EQNR.OL')).toHaveLength(1);
    expect(finalTxs[0].shares).toBe(120);
  });
});
