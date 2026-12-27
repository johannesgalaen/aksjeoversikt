import { NextRequest, NextResponse } from 'next/server';
import { handleApiError } from '@/lib/api-helpers';
import { resolveDataDir, sanitizeTicker } from '@/lib/data-dir';
import { resolveWithholdingTaxPct } from '@/lib/dividends';
import { getFxRatesToNok } from '@/lib/market-data';
import { confirmDividendInputSchema } from '@/lib/schemas';
import {
  appendTransaction,
  computeTransactionFingerprint,
  ConflictError,
  NotFoundError,
  readAccounts,
  readCompany,
  readDividendsConfig,
  readTransactions,
} from '@/lib/storage';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

function daysBetween(aIso: string, bIso: string): number {
  const a = new Date(`${aIso}T00:00:00Z`).getTime();
  const b = new Date(`${bIso}T00:00:00Z`).getTime();
  return Math.abs(Math.round((b - a) / (24 * 60 * 60 * 1000)));
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const body: unknown = await request.json();
    const parsed = confirmDividendInputSchema.parse(body);
    const ticker = sanitizeTicker(parsed.ticker);

    const dataDir = resolveDataDir();
    const [company, divConfig, accounts, existingTxs, fxRates] = await Promise.all([
      readCompany(ticker, dataDir.dir),
      readDividendsConfig(ticker, dataDir.dir),
      readAccounts(dataDir.dir),
      readTransactions(dataDir.dir),
      getFxRatesToNok([parsed.currency]),
    ]);

    if (!company) {
      throw new NotFoundError(`Fant ikke selskap ${ticker}.`);
    }

    // Resolve target account: explicit -> account where stock is held -> first investment account
    let accountId = parsed.account_id?.trim() || '';
    if (!accountId) {
      const priorTrade = [...existingTxs]
        .reverse()
        .find(
          (tx) =>
            tx.ticker.toUpperCase() === ticker &&
            (tx.type === 'buy' || tx.type === 'opening_balance')
        );
      accountId =
        priorTrade?.account_id ??
        accounts.find((a) => a.category === 'investment')?.id ??
        accounts[0]?.id ??
        'nordnet-ask';
    }

    const currency = (parsed.currency || company.currency).toUpperCase();
    const fxRate =
      parsed.fx_rate ??
      (currency === 'NOK' ? 1 : fxRates.rates[currency] ?? 1);

    const whtPct =
      parsed.withholding_tax_pct !== undefined
        ? parsed.withholding_tax_pct
        : resolveWithholdingTaxPct(company, divConfig).pct;

    const grossLocalTotal = parsed.shares * parsed.amount_per_share;
    const withholdingTaxLocal = grossLocalTotal * (whtPct / 100);
    const netDpsLocal = parsed.amount_per_share * (1 - whtPct / 100);

    const txCandidate = {
      date: parsed.pay_date,
      account_id: accountId,
      ticker,
      type: 'dividend' as const,
      shares: parsed.shares,
      price: Math.round(netDpsLocal * 10000) / 10000,
      currency,
      fx_rate: Math.round(fxRate * 10000) / 10000,
      fee: 0,
      note:
        parsed.note?.trim() ||
        `Bekreftet ${parsed.is_extraordinary ? 'ekstraordinært ' : ''}utbytte (${
          parsed.ex_date ? `ex ${parsed.ex_date}, ` : ''
        }kildeskatt ${whtPct} %)`,
      withholding_tax_pct: whtPct,
      withholding_tax_amount: Math.round(withholdingTaxLocal * 10000) / 10000,
      gross_amount: Math.round(grossLocalTotal * 10000) / 10000,
      is_extraordinary: Boolean(parsed.is_extraordinary),
    };

    // Strict duplicate check against existing transactions.csv & Nordnet CSV imports
    const candidateFp = computeTransactionFingerprint(txCandidate);
    const duplicate = existingTxs.find((tx) => {
      if (tx.type !== 'dividend') return false;
      if (computeTransactionFingerprint(tx) === candidateFp) return true;
      const sameTicker = tx.ticker.toUpperCase() === ticker;
      const sameAccount = tx.account_id === accountId;
      const nearDate =
        daysBetween(tx.date, parsed.pay_date) <= 10 ||
        (parsed.ex_date ? daysBetween(tx.date, parsed.ex_date) <= 14 : false);
      const similarShares =
        tx.shares > 0 && Math.abs(tx.shares - parsed.shares) / parsed.shares <= 0.02;
      const similarAmount =
        tx.price > 0 &&
        (Math.abs(tx.price - netDpsLocal) / Math.max(netDpsLocal, 0.0001) <= 0.08 ||
          Math.abs(tx.price - parsed.amount_per_share) / parsed.amount_per_share <= 0.08);
      return sameTicker && sameAccount && nearDate && similarShares && similarAmount;
    });

    if (duplicate) {
      throw new ConflictError(
        `Utbytte for ${ticker} rundt ${parsed.pay_date} er allerede registrert i transaksjonsloggen (dato ${duplicate.date}).`
      );
    }

    const result = await appendTransaction(txCandidate, dataDir.dir);

    return NextResponse.json(
      {
        ok: true,
        ...result,
      },
      { status: 201 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
