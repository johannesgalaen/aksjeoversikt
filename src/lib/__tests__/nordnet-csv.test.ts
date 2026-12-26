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
});
