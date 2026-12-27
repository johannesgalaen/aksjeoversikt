import { describe, expect, it } from 'vitest';
import {
  decodeNordnetCsvInput,
  parseNordnetCsv,
  parseNorwegianNumber,
} from '../nordnet-csv';
import type { Account, CompanyConfig, Transaction } from '../types';

const accounts: Account[] = [
  {
    id: 'nordnet-ask',
    name: 'Nordnet ASK',
    provider: 'Nordnet',
    type: 'ASK',
    category: 'investment',
    currency: 'NOK',
    cash: 25000,
  },
  {
    id: 'nordnet-af',
    name: 'Nordnet AF',
    provider: 'Nordnet',
    type: 'AF',
    category: 'investment',
    currency: 'NOK',
    cash: 15000,
  },
  {
    id: 'nordnet-ikz',
    name: 'Nordnet IKZ',
    provider: 'Nordnet',
    type: 'IKZ',
    category: 'investment',
    currency: 'NOK',
    cash: 5000,
  },
];

const companies: CompanyConfig[] = [
  {
    ticker: 'EQNR.OL',
    name: 'Equinor ASA',
    exchange: 'OSE',
    currency: 'NOK',
    sector: 'Energi',
    country: 'Norge',
    status: 'portfolio',
    newsweb_issuer: 'EQNR',
    tags: [],
  },
  {
    ticker: 'MSFT',
    name: 'Microsoft Corp.',
    exchange: 'NASDAQ',
    currency: 'USD',
    sector: 'Teknologi',
    country: 'USA',
    status: 'portfolio',
    tags: [],
  },
];

describe('Norwegian number parsing & encoding decoding', () => {
  it('parses Norwegian comma decimals, space thousands, NBSP, and dot thousands', () => {
    expect(parseNorwegianNumber('259,40')).toBeCloseTo(259.4, 4);
    expect(parseNorwegianNumber('12 345,67')).toBeCloseTo(12345.67, 4);
    expect(parseNorwegianNumber('12\u00A0345,67')).toBeCloseTo(12345.67, 4);
    expect(parseNorwegianNumber('1.234,56')).toBeCloseTo(1234.56, 4);
    expect(parseNorwegianNumber('−442,50')).toBeCloseTo(-442.5, 4);
    expect(parseNorwegianNumber('442.50')).toBeCloseTo(442.5, 4);
    expect(parseNorwegianNumber('')).toBe(0);
  });

  it('decodes UTF-8 BOM, UTF-16LE BOM, and UTF-16BE BOM buffers cleanly', () => {
    const sample = 'Handelsdag;Portefølje;Transaksjonstype';

    const utf8Bom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(sample, 'utf8')]);
    expect(decodeNordnetCsvInput(utf8Bom)).toEqual({ text: sample, encoding: 'utf-8' });

    const utf16LeBom = Buffer.concat([
      Buffer.from([0xff, 0xfe]),
      Buffer.from(sample, 'utf16le'),
    ]);
    expect(decodeNordnetCsvInput(utf16LeBom)).toEqual({ text: sample, encoding: 'utf-16le' });

    // Build UTF-16BE from UTF-16LE by byte-swapping
    const le = Buffer.from(sample, 'utf16le');
    const be = Buffer.allocUnsafe(le.length);
    for (let i = 0; i + 1 < le.length; i += 2) {
      be[i] = le[i + 1];
      be[i + 1] = le[i];
    }
    const utf16BeBom = Buffer.concat([Buffer.from([0xfe, 0xff]), be]);
    expect(decodeNordnetCsvInput(utf16BeBom)).toEqual({ text: sample, encoding: 'utf-16be' });
  });
});

describe('parseNordnetCsv', () => {
  const sampleCsv = [
    'Id;Bokføringsdag;Handelsdag;Portefølje;Transaksjonstype;Verdipapir;ISIN;Antall;Kurs;Avgifter;Beløp;Valuta;Vekslingskurs;Transaksjonstekst',
    '1001;2026-09-12;2026-09-12;Aksjesparekonto (ASK);KJØPT;EQNR;NO0010096985;30;259,40;49,00;-7 831,00;NOK;1,0000;Økte i Equinor',
    '1002;2026-10-05;2026-10-05;Aksje- og fondskonto (AF);KJØPT;MSFT;US5949181045;5;442,50;79,00;-24 084,63;USD;10,8500;Skyvekst',
    '1003;2026-10-15;2026-10-15;Investeringskonto Zero (IKZ);UTBYTTE;EVO;SE0012673267;10;26,50;0;265,00;SEK;1,0200;Utbytte',
    '1004;2026-10-20;2026-10-20;Aksjesparekonto (ASK);INNSKUDD;;;-;;0;15 000,00;NOK;1,0000;Månedlig sparing',
    '1005;2026-10-21;2026-10-21;Aksjesparekonto (ASK);SOLGT;DNB;NO0010161896;20;230,00;49,00;4 551,00;NOK;1,0000;Trimming',
    '1006;2026-10-22;2026-10-22;Aksje- og fondskonto (AF);KILDESKATT;MSFT;US5949181045;0;0;0;-120,00;USD;10,8500;Skatt',
  ].join('\n');

  it('maps ASK/AF/IKZ accounts, transaction types, tickers/ISIN suffixes, and skips tax lines', () => {
    const result = parseNordnetCsv(sampleCsv, {
      accounts,
      companies,
      existingTransactions: [],
    });

    expect(result.errors).toHaveLength(0);
    expect(result.skipped).toHaveLength(1);
    expect(result.newRows).toHaveLength(5);

    const [eqnr, msft, evo, deposit, dnb] = result.newRows;

    expect(eqnr.transaction).toMatchObject({
      date: '2026-09-12',
      account_id: 'nordnet-ask',
      ticker: 'EQNR.OL',
      type: 'buy',
      shares: 30,
      price: 259.4,
      fee: 49,
      currency: 'NOK',
      fx_rate: 1,
    });

    expect(msft.transaction).toMatchObject({
      account_id: 'nordnet-af',
      ticker: 'MSFT',
      type: 'buy',
      shares: 5,
      price: 442.5,
      currency: 'USD',
      fx_rate: 10.85,
      fee: 79,
    });

    expect(evo.transaction).toMatchObject({
      account_id: 'nordnet-ikz',
      ticker: 'EVO.ST',
      type: 'dividend',
      shares: 10,
      price: 26.5,
      currency: 'SEK',
    });

    expect(deposit.transaction).toMatchObject({
      account_id: 'nordnet-ask',
      ticker: 'CASH',
      type: 'deposit',
      shares: 1,
      price: 15000,
    });

    expect(dnb.transaction).toMatchObject({
      account_id: 'nordnet-ask',
      ticker: 'DNB.OL',
      type: 'sell',
      shares: 20,
      price: 230,
    });
  });

  it('deterministically detects duplicates against existing transactions and UTF-16LE buffers', () => {
    const existing: Transaction[] = [
      {
        id: 'existing-1',
        date: '2026-09-12',
        account_id: 'nordnet-ask',
        ticker: 'EQNR.OL',
        type: 'buy',
        shares: 30,
        price: 259.4,
        currency: 'NOK',
        fx_rate: 1,
        fee: 49,
        note: 'Eksisterende post',
      },
    ];

    const utf16Buf = Buffer.concat([
      Buffer.from([0xff, 0xfe]),
      Buffer.from(sampleCsv, 'utf16le'),
    ]);

    const result = parseNordnetCsv(utf16Buf, {
      accounts,
      companies,
      existingTransactions: existing,
    });

    expect(result.detectedEncoding).toBe('utf-16le');
    expect(result.duplicates).toHaveLength(1);
    expect(result.duplicates[0].transaction.ticker).toBe('EQNR.OL');
    expect(result.newRows).toHaveLength(4);
    expect(result.summary).toEqual({
      totalRows: 6,
      newCount: 4,
      duplicateCount: 1,
      skippedCount: 1,
      errorCount: 0,
    });
  });

  it('parses Nordnet Holdings/Portfolio TSV export with NBSP headers, implied FX, and sum skipping', () => {
    const holdingsTsv = [
      'Handel\tValuta\tAntall\tGAV\t% i dag\tsiste kurs\tBelåningsverdi\tVerdi NOK\tAvkast.\tAvkast.\u00A0NOK\tISIN\tMarket',
      'Equinor\tNOK\t100\t270,50\t1,20\t280,00\t80%\t28 000,00\t3,51%\t950,00\tNO0010096985\tNO',
      'Constellation Software\tCAD\t10\t3 200,00\t0,50\t3 500,00\t70%\t280 000,00\t9,38%\t24 000,00\tCA21037X1006\tCA',
      'Totalt\tNOK\t\t\t\t\t\t308 000,00\t\t24 950,00\t\t',
    ].join('\n');

    const result = parseNordnetCsv(holdingsTsv, {
      accounts,
      companies,
      existingTransactions: [],
      defaultAccountId: 'nordnet-ask',
      openingBalanceDate: '2026-12-26',
    });

    expect(result.detectedFormat).toBe('holdings');
    expect(result.errors).toHaveLength(0);
    expect(result.skipped).toHaveLength(1);
    expect(result.newRows).toHaveLength(2);

    const [eqnr, csu] = result.newRows;
    expect(eqnr.transaction).toMatchObject({
      date: '2026-12-26',
      account_id: 'nordnet-ask',
      ticker: 'EQNR.OL',
      type: 'opening_balance',
      shares: 100,
      price: 270.5,
      currency: 'NOK',
      fx_rate: 1,
      fee: 0,
    });
    expect(csu.isin).toBe('CA21037X1006');
    expect(csu.market).toBe('CA');
    expect(csu.transaction.currency).toBe('CAD');
    expect(csu.transaction.price).toBeCloseTo(3200, 2);
    expect(csu.transaction.fx_rate).toBeCloseTo(8.0, 2);

    // Date-independent opening_balance duplicate detection
    const reimport = parseNordnetCsv(holdingsTsv, {
      accounts,
      companies,
      existingTransactions: [
        { id: 'op-1', ...eqnr.transaction, date: '2026-12-20' },
      ],
      defaultAccountId: 'nordnet-ask',
      openingBalanceDate: '2026-12-26',
    });
    expect(reimport.duplicates).toHaveLength(1);
    expect(reimport.newRows).toHaveLength(1);
  });

  it('supports English/Swedish transaction headers, sep= line, and Latin-1 decoding', () => {
    const enCsv = [
      'sep=;',
      'Trade date;Account;Transaction type;Security;ISIN;Quantity;Price;Fee;Amount;Currency',
      '2026-11-01;ASK;BUY;MSFT;US5949181045;2;450.00;50.00;-950.00;USD',
    ].join('\n');

    const res = parseNordnetCsv(enCsv, { accounts, companies, existingTransactions: [] });
    expect(res.detectedFormat).toBe('transactions');
    expect(res.errors).toHaveLength(0);
    expect(res.newRows).toHaveLength(1);
    expect(res.newRows[0].transaction.ticker).toBe('MSFT');

    // Latin-1 encoded header containing "ø" (0xF8)
    const latin1Buf = Buffer.from(
      'Bokføringsdag;Portefølje;Transaksjonstype;Verdipapir;ISIN;Antall;Kurs;Avgifter;Beløp;Valuta\n' +
        '2026-11-02;ASK;KJØPT;EQNR;NO0010096985;10;275,00;29,00;-2 779,00;NOK',
      'latin1'
    );
    const l1Res = parseNordnetCsv(latin1Buf, { accounts, companies, existingTransactions: [] });
    expect(l1Res.detectedEncoding).toBe('latin1');
    expect(l1Res.errors).toHaveLength(0);
    expect(l1Res.newRows).toHaveLength(1);
    expect(l1Res.newRows[0].transaction.ticker).toBe('EQNR.OL');
  });

  it('fixes #7 Market word-boundary regexes (NYSE never gets .ST, IE fund never gets .OL) and #8 Avkast. NOK purchase FX', () => {
    const tsv12Col = [
      'Handel\tValuta\tAntall\tGAV\t% i dag\tsiste kurs\tBelåningsverdi\tVerdi NOK\tAvkast.\tAvkast.\u00A0NOK\tISIN\tMarket',
      // 1. US stock on "New York Stock Exchange" with POSITIVE Avkast. NOK -> must stay bare US ticker (NO .ST!)
      // Value = 55 000 NOK, Gain = +5 000 NOK => CostBasisNok = 50 000 NOK => purchaseFX = 50 000 / (50 * 100) = 10.0000
      'ACME\tUSD\t50\t100,0000\t1,10%\t100,00\t70%\t55 000,00\t10,00%\t5 000,00\tUS0000000001\tNew York Stock Exchange',
      // 2. US stock on "New York Stock Exchange" with NEGATIVE Avkast. NOK (preserve minus sign!)
      // Value = 40 000 NOK, Gain = -10 000 NOK => CostBasisNok = 50 000 NOK => purchaseFX = 50 000 / (25 * 200) = 10.0000
      'BETA\tUSD\t25\t200,0000\t-0,50%\t160,00\t70%\t40 000,00\t-20,00%\t-10 000,00\tUS0000000002\tNew York Stock Exchange',
      // 3. US stock with missing Avkast. NOK -> falls back to current FX = 33 000 / (30 * 100) = 11.0000
      'GAMMA\tUSD\t30\t95,00\t0,00%\t100,00\t70%\t33 000,00\t\t-\tUS0000000003\tNasdaq',
      // 4. Oslo Børs -> .OL
      'DNB\tNOK\t40\t220,50\t0,40%\t230,00\t80%\t9 200,00\t4,31%\t380,00\tNO0010161896\tOslo Børs',
      // 5. Nasdaq Stockholm AB -> .ST
      'VOLV B\tSEK\t20\t250,00\t0,20%\t260,00\t80%\t5 400,00\t4,00%\t200,00\tSE0000115446\tNasdaq Stockholm AB',
      // 6. Nasdaq Copenhagen A/S -> .CO
      'NOVO B\tDKK\t10\t700,00\t0,30%\t750,00\t80%\t11 800,00\t7,14%\t800,00\tDK0062498333\tNasdaq Copenhagen A/S',
      // 7. Empty Market + IE-ISIN mutual fund in NOK with 4-decimal shares & GAV -> MUST NOT become NORDNET.OL!
      'Nordnet Global Indeks\tNOK\t12,3456\t142,3875\t0,15%\t160,00\t80%\t1 975,30\t12,37%\t217,44\tIE0000000001\t',
    ].join('\n');

    const res = parseNordnetCsv(tsv12Col, {
      accounts,
      companies,
      existingTransactions: [],
      defaultAccountId: 'nordnet-af',
      openingBalanceDate: '2026-12-26',
    });

    expect(res.detectedFormat).toBe('holdings');
    expect(res.errors).toHaveLength(0);
    expect(res.newRows).toHaveLength(7);

    const [acme, beta, gamma, dnb, volv, novo, fund] = res.newRows;

    // 1. NYSE positive Avkast. NOK -> bare US ticker, exact purchase FX = 10.0
    expect(acme.transaction.ticker).toBe('ACME');
    expect(acme.transaction.ticker).not.toMatch(/\.ST$/);
    expect(acme.purchaseFxSource).toBe('avkast_nok');
    expect(acme.transaction.fx_rate).toBeCloseTo(10.0, 4);
    expect(acme.lastPrice).toBeCloseTo(100, 4);
    const acmeCostNok = acme.transaction.shares * acme.transaction.price * acme.transaction.fx_rate;
    expect(acmeCostNok).toBeCloseTo(50_000, 2);
    expect((55_000 - acmeCostNok) / acmeCostNok).toBeCloseTo(5_000 / 50_000, 6);

    // 2. NYSE negative Avkast. NOK -> bare US ticker, minus sign preserved -> CostBasisNok = 50,000, FX = 10.0
    expect(beta.transaction.ticker).toBe('BETA');
    expect(beta.transaction.ticker).not.toMatch(/\.ST$/);
    expect(beta.purchaseFxSource).toBe('avkast_nok');
    expect(beta.transaction.fx_rate).toBeCloseTo(10.0, 4);
    const betaCostNok = beta.transaction.shares * beta.transaction.price * beta.transaction.fx_rate;
    expect(betaCostNok).toBeCloseTo(50_000, 2);
    expect((40_000 - betaCostNok) / betaCostNok).toBeCloseTo(-10_000 / 50_000, 6);

    // 3. Missing Avkast. NOK -> falls back cleanly to current_fx
    expect(gamma.transaction.ticker).toBe('GAMMA');
    expect(gamma.purchaseFxSource).toBe('current_fx');
    expect(gamma.transaction.fx_rate).toBeCloseTo(11.0, 4);

    // 4-6. Nordic exchanges resolve to exact Yahoo suffixes
    expect(dnb.transaction.ticker).toBe('DNB.OL');
    expect(volv.transaction.ticker).toMatch(/\.ST$/);
    expect(novo.transaction.ticker).toMatch(/\.CO$/);

    // 7. IE mutual fund with empty Market -> NEVER NORDNET.OL, uses ISIN fallback & sets assetType: 'index_fund'
    expect(fund.transaction.ticker).toBe('IE0000000001');
    expect(fund.transaction.ticker).not.toBe('NORDNET.OL');
    expect(fund.assetType).toBe('index_fund');
    expect(fund.transaction.shares).toBeCloseTo(12.3456, 4);
    expect(fund.transaction.price).toBeCloseTo(142.3875, 4);
    expect(fund.purchaseFxSource).toBe('nok');
  });

  it('handles #18 hardening: multi-dot numbers, Valutakurs!=Kurs, GBp/GBX 100x, BATS.L/BTI isolation & idempotent re-import', () => {
    // 1. Multi-dot thousands, apostrophe thousands, NBSP, negative signs & 4 decimals
    expect(parseNorwegianNumber('1.234.567')).toBe(1234567);
    expect(parseNorwegianNumber('-1.234.567')).toBe(-1234567);
    expect(parseNorwegianNumber("1'234'567,89")).toBeCloseTo(1234567.89, 2);
    expect(parseNorwegianNumber('142.3875')).toBeCloseTo(142.3875, 4);
    expect(parseNorwegianNumber('-12,3456')).toBeCloseTo(-12.3456, 4);

    // 2. Valutakurs MUST NEVER be partially matched as Kurs (stock price)
    const txWithValutakursFirst = [
      'Handelsdag;Portefølje;Transaksjonstype;Verdipapir;ISIN;Antall;Valutakurs;Beløp;Valuta;Kurs',
      '2026-11-10;AF;KJØPT;MSFT;US5949181045;4;10,9000;-19 620,00;USD;450,00',
    ].join('\n');
    const txRes = parseNordnetCsv(txWithValutakursFirst, {
      accounts,
      companies,
      existingTransactions: [],
    });
    expect(txRes.errors).toHaveLength(0);
    expect(txRes.newRows[0].transaction.price).toBeCloseTo(450, 2);
    expect(txRes.newRows[0].transaction.fx_rate).toBeCloseTo(10.9, 4);

    // Also when Kurs column is absent and only Valutakurs + Beløp exist -> price derived from Beløp/Antall, NOT Valutakurs!
    const txNoKurs = [
      'Handelsdag;Portefølje;Transaksjonstype;Verdipapir;ISIN;Antall;Valutakurs;Beløp;Valuta',
      '2026-11-10;AF;KJØPT;MSFT;US5949181045;4;10,9000;-1 800,00;USD',
    ].join('\n');
    const txNoKursRes = parseNordnetCsv(txNoKurs, {
      accounts,
      companies,
      existingTransactions: [],
    });
    expect(txNoKursRes.newRows[0].transaction.price).toBeCloseTo(450, 2);
    expect(txNoKursRes.newRows[0].transaction.fx_rate).toBeCloseTo(10.9, 4);

    // 3. BATS.L (GBP, GB ISIN) vs BTI (USD, US ISIN) isolation + automatic GBp/GBX 100x normalization!
    const dualCompanies: CompanyConfig[] = [
      ...companies,
      {
        ticker: 'BTI',
        name: 'British American Tobacco p.l.c.',
        exchange: 'NYSE',
        currency: 'USD',
        sector: 'Dagligvare',
        country: 'Storbritannia',
        status: 'portfolio',
        tags: [],
      },
    ];

    const londonHoldingsTsv = [
      'Handel\tValuta\tAntall\tGAV\t% i dag\tsiste kurs\tBelåningsverdi\tVerdi NOK\tAvkast.\tAvkast.\u00A0NOK\tISIN\tMarket',
      // Implicit pence: Valuta=GBP, GAV=2 850,00 (pence), siste=2 900,00 (pence), Verdi NOK=39 730, Avkast NOK=685 -> cost=39 045 -> FX=13.7000
      'British American Tobacco\tGBP\t100\t2 850,00\t0,50%\t2 900,00\t70%\t39 730,00\t1,75%\t685,00\tGB0002875804\tLondon Stock Exchange',
      // Explicit GBX currency
      'Example UK Plc\tGBX\t50\t1 200,00\t0,00%\t1 250,00\t70%\t8 562,50\t4,17%\t342,50\tGB0000000099\tLondon Stock Exchange',
    ].join('\n');

    const ukRes = parseNordnetCsv(londonHoldingsTsv, {
      accounts,
      companies: dualCompanies,
      existingTransactions: [],
      defaultAccountId: 'nordnet-af',
      openingBalanceDate: '2026-12-26',
    });
    expect(ukRes.errors).toHaveLength(0);
    expect(ukRes.newRows).toHaveLength(2);

    const [batsRow, ukRow] = ukRes.newRows;
    // MUST NOT collapse into BTI (USD) despite identical company name prefix!
    expect(batsRow.transaction.ticker).not.toBe('BTI');
    expect(batsRow.transaction.ticker).toMatch(/\.L$/);
    expect(batsRow.transaction.currency).toBe('GBP');
    expect(batsRow.transaction.price).toBeCloseTo(28.5, 4);
    expect(batsRow.lastPrice).toBeCloseTo(29.0, 4);
    expect(batsRow.transaction.fx_rate).toBeCloseTo(13.7, 3);
    expect(batsRow.purchaseFxSource).toBe('avkast_nok');
    expect(batsRow.expectedValueNok).toBeCloseTo(39_730, 2);

    expect(ukRow.transaction.currency).toBe('GBP');
    expect(ukRow.transaction.price).toBeCloseTo(12.0, 4);
    expect(ukRow.lastPrice).toBeCloseTo(12.5, 4);

    // 4. Idempotent opening_balance re-import:
    //    - Unchanged position -> duplicates
    //    - Changed shares/price on same (account_id, ticker) -> newRows with replacesExistingOpeningBalance: true
    const existingOpenings: Transaction[] = [
      {
        id: 'op-eqnr',
        date: '2026-12-01',
        account_id: 'nordnet-ask',
        ticker: 'EQNR.OL',
        type: 'opening_balance',
        shares: 100,
        price: 270.5,
        currency: 'NOK',
        fx_rate: 1,
        fee: 0,
        note: '',
      },
      {
        id: 'op-msft',
        date: '2026-12-01',
        account_id: 'nordnet-ask',
        ticker: 'MSFT',
        type: 'opening_balance',
        shares: 10,
        price: 400,
        currency: 'USD',
        fx_rate: 10.5,
        fee: 0,
        note: '',
      },
    ];

    const reimportTsv = [
      'Handel\tValuta\tAntall\tGAV\t% i dag\tsiste kurs\tBelåningsverdi\tVerdi NOK\tAvkast.\tAvkast.\u00A0NOK\tISIN\tMarket',
      // Exact same EQNR.OL (within tolerance) -> MUST be classified as duplicate
      'EQNR\tNOK\t100\t270,50\t0,00%\t275,00\t80%\t27 500,00\t1,66%\t450,00\tNO0010096985\tOslo Børs',
      // Updated MSFT (15 shares instead of 10) -> MUST be in newRows with replacesExistingOpeningBalance: true
      'MSFT\tUSD\t15\t410,00\t0,00%\t450,00\t70%\t74 250,00\t14,00%\t9 150,00\tUS5949181045\tNasdaq',
    ].join('\n');

    const reRes = parseNordnetCsv(reimportTsv, {
      accounts,
      companies,
      existingTransactions: existingOpenings,
      defaultAccountId: 'nordnet-ask',
      openingBalanceDate: '2026-12-26',
    });

    expect(reRes.duplicates).toHaveLength(1);
    expect(reRes.duplicates[0].transaction.ticker).toBe('EQNR.OL');

    expect(reRes.newRows).toHaveLength(1);
    expect(reRes.newRows[0].transaction.ticker).toBe('MSFT');
    expect(reRes.newRows[0].replacesExistingOpeningBalance).toBe(true);
    expect(reRes.newRows[0].previousOpeningShares).toBe(10);
    expect(reRes.newRows[0].previousOpeningPrice).toBe(400);
  });
});
