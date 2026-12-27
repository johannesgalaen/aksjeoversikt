import { NextRequest, NextResponse } from 'next/server';
import { handleApiError } from '@/lib/api-helpers';
import { resolveDataDir } from '@/lib/data-dir';
import { inferFrequencyFromEvents } from '@/lib/dividends';
import {
  getDividendMarketHistory,
  getFxRatesToNok,
  getQuote,
  inferAssetTypeFromQuoteType,
  lookupCompany,
  resolveTickerByIsinOrName,
} from '@/lib/market-data';
import {
  computeOpeningAccountTickerKey,
  computeOpeningBalanceKey,
  isLikelyFundOrEtf,
  isOpeningBalanceEquivalent,
  parseNordnetCsv,
} from '@/lib/nordnet-csv';
import { nordnetImportRequestSchema } from '@/lib/schemas';
import {
  addCompany,
  appendTransaction,
  computeTransactionFingerprint,
  promoteCompanyToPortfolioIfWatchlist,
  readAccounts,
  readAllCompanies,
  readTransactions,
  removeOpeningBalancesForAccountTicker,
  writeDividendsConfig,
} from '@/lib/storage';
import type {
  AssetType,
  NordnetImportPreview,
  ParsedNordnetRow,
  Transaction,
} from '@/lib/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

interface CommitRowWithMetadata extends Omit<Transaction, 'id'> {
  asset_type?: AssetType;
  rawSecurity?: string;
  lastPrice?: number;
}

async function enrichAndRededuplicatePreview(
  preview: NordnetImportPreview,
  existingTransactions: Transaction[],
  existingCompanyTickers: Set<string>
): Promise<NordnetImportPreview> {
  const allRows: ParsedNordnetRow[] = [...preview.newRows, ...preview.duplicates];
  if (allRows.length === 0) return preview;

  const extraCurrencies = Array.from(
    new Set(
      allRows
        .map((r) => r.transaction.currency.toUpperCase())
        .filter((c) => c && c !== 'NOK')
    )
  );
  const fxRates = await getFxRatesToNok(extraCurrencies);

  await Promise.all(
    allRows.map(async (row) => {
      const tx = row.transaction;
      if (tx.ticker === 'CASH') return;

      // Resolve exact Yahoo ticker via ISIN/name/price-hint if not already known in local companies (#28)
      if (!existingCompanyTickers.has(tx.ticker.toUpperCase())) {
        if (row.isin || row.rawSecurity) {
          const resolved = await resolveTickerByIsinOrName(
            row.isin,
            row.rawSecurity,
            tx.currency,
            row.market,
            row.lastPrice
          );
          if (resolved) {
            tx.ticker = resolved.toUpperCase();
          }
        }
      }

      // Auto-detect ETF / mutual fund asset_type
      if (
        row.assetType !== 'index_fund' &&
        (tx.ticker.endsWith('.IR') ||
          isLikelyFundOrEtf(row.rawSecurity, row.isin, row.market) ||
          inferAssetTypeFromQuoteType(undefined, row.rawSecurity) === 'index_fund')
      ) {
        row.assetType = 'index_fund';
      }

      // Enrich missing FX rate for non-NOK currencies
      if (tx.currency.toUpperCase() !== 'NOK' && tx.fx_rate === 1 && fxRates) {
        const rate = fxRates.rates[tx.currency.toUpperCase()];
        if (rate && Number.isFinite(rate) && rate > 0) {
          tx.fx_rate = Math.round(rate * 10000) / 10000;
          if (!row.purchaseFxSource) {
            row.purchaseFxSource = 'current_fx';
          }
        }
      }

      // #18: Lightweight quote sanity check (currency mismatch + expected vs computed NOK value)
      try {
        const quote = await getQuote(tx.ticker, row.lastPrice ?? tx.price, tx.currency);
        const hasMarketQuote =
          (quote.source === 'live' || quote.source === 'cache') &&
          quote.price !== null &&
          quote.price > 0;
        const resolvedCurrency = quote.currency.toUpperCase();
        row.resolvedCurrency = resolvedCurrency;

        // #28: Trust Yahoo quoteType when available (so resolved EQUITY like GOOGL is never misclassified as index_fund!)
        if (quote.quoteType === 'EQUITY') {
          row.assetType = 'equity';
        } else if (quote.quoteType === 'ETF' || quote.quoteType === 'MUTUALFUND') {
          row.assetType = 'index_fund';
        }

        const currencyMismatch =
          hasMarketQuote && resolvedCurrency !== tx.currency.toUpperCase();
        row.currencyMismatch = currencyMismatch;

        const effectivePrice = hasMarketQuote && quote.price ? quote.price : (row.lastPrice ?? tx.price);
        const effectiveCurrency = hasMarketQuote ? resolvedCurrency : tx.currency.toUpperCase();
        const liveFx =
          effectiveCurrency === 'NOK'
            ? 1
            : fxRates?.rates[effectiveCurrency] ?? tx.fx_rate;

        if (tx.shares > 0 && effectivePrice > 0 && liveFx > 0) {
          const computedValueNok = Math.round(tx.shares * effectivePrice * liveFx * 100) / 100;
          row.computedValueNok = computedValueNok;

          if (currencyMismatch) {
            row.valueSanityWarning = `Valutaavvik: Nordnet har ${tx.currency}, men ${tx.ticker} handles i ${resolvedCurrency}. Sjekk ticker før import.`;
          } else if (row.expectedValueNok && row.expectedValueNok > 0) {
            const diffPct =
              (Math.abs(computedValueNok - row.expectedValueNok) / row.expectedValueNok) * 100;
            if (diffPct > 5) {
              row.valueSanityWarning = `Verdiavvik (${diffPct.toFixed(1)} %): beregnet ${Math.round(
                computedValueNok
              ).toLocaleString('nb-NO')} kr mot Nordnets ${Math.round(
                row.expectedValueNok
              ).toLocaleString('nb-NO')} kr. Sjekk ticker/valuta.`;
            }
          }
        }
      } catch {
        // Offline / lookup failed — leave sanity metadata unset
      }

      row.fingerprint = computeTransactionFingerprint(tx);
    })
  );

  // Re-run deterministic idempotent deduplication with resolved tickers and enriched FX
  const existingFpCounts = new Map<string, number>();
  const existingOpeningKeys = new Set<string>();
  const existingOpeningByAccTicker = new Map<string, Transaction>();
  for (const tx of existingTransactions) {
    const fp = computeTransactionFingerprint(tx);
    existingFpCounts.set(fp, (existingFpCounts.get(fp) ?? 0) + 1);
    if (tx.type === 'opening_balance') {
      existingOpeningKeys.add(computeOpeningBalanceKey(tx));
      existingOpeningByAccTicker.set(computeOpeningAccountTickerKey(tx), tx);
    }
  }

  const seenInBatch = new Set<string>();
  const seenOpeningInBatch = new Set<string>();
  const seenAccTickerInBatch = new Set<string>();
  const newRows: ParsedNordnetRow[] = [];
  const duplicates: ParsedNordnetRow[] = [];

  allRows.sort((a, b) => a.rowNumber - b.rowNumber);

  for (const row of allRows) {
    // Reset replacement flags before recomputing post-ticker-resolution
    row.replacesExistingOpeningBalance = undefined;
    row.previousOpeningShares = undefined;
    row.previousOpeningPrice = undefined;

    const existingCount = existingFpCounts.get(row.fingerprint) ?? 0;
    const isOpening = row.transaction.type === 'opening_balance';
    const accTickerKey = isOpening ? computeOpeningAccountTickerKey(row.transaction) : '';
    const existingOpening = isOpening ? existingOpeningByAccTicker.get(accTickerKey) : undefined;

    const isOpeningDup =
      isOpening &&
      (existingOpeningKeys.has(computeOpeningBalanceKey(row.transaction)) ||
        seenOpeningInBatch.has(computeOpeningBalanceKey(row.transaction)) ||
        seenAccTickerInBatch.has(accTickerKey) ||
        (existingOpening !== undefined &&
          isOpeningBalanceEquivalent(existingOpening, row.transaction)));

    if (existingCount > 0 || seenInBatch.has(row.fingerprint) || isOpeningDup) {
      if (existingCount > 0) {
        existingFpCounts.set(row.fingerprint, existingCount - 1);
      }
      duplicates.push(row);
    } else {
      if (isOpening && existingOpening) {
        row.replacesExistingOpeningBalance = true;
        row.previousOpeningShares = existingOpening.shares;
        row.previousOpeningPrice = existingOpening.price;
      }
      seenInBatch.add(row.fingerprint);
      if (isOpening) {
        seenOpeningInBatch.add(computeOpeningBalanceKey(row.transaction));
        seenAccTickerInBatch.add(accTickerKey);
      }
      newRows.push(row);
    }
  }

  return {
    ...preview,
    newRows,
    duplicates,
    summary: {
      ...preview.summary,
      newCount: newRows.length,
      duplicateCount: duplicates.length,
    },
  };
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const dataDir = resolveDataDir();
    const [accounts, companies, existingTransactions] = await Promise.all([
      readAccounts(dataDir.dir),
      readAllCompanies(dataDir.dir),
      readTransactions(dataDir.dir),
    ]);
    const existingCompanyTickers = new Set(
      companies.map((c) => c.ticker.toUpperCase())
    );

    const contentType = request.headers.get('content-type') ?? '';
    let mode: 'preview' | 'commit' = 'preview';
    let rawCsvInput: string | Buffer = '';
    let defaultAccountId: string | undefined;
    let openingBalanceDate: string | undefined;
    let accountMapping: Record<string, string> | undefined;
    let explicitRows: CommitRowWithMetadata[] | undefined;

    if (contentType.includes('multipart/form-data')) {
      const formData = await request.formData();
      const modeVal = formData.get('mode');
      mode = modeVal === 'commit' ? 'commit' : 'preview';
      const defaultAccVal = formData.get('defaultAccountId');
      if (typeof defaultAccVal === 'string' && defaultAccVal.trim()) {
        defaultAccountId = defaultAccVal.trim();
      }
      const openDateVal = formData.get('openingBalanceDate');
      if (typeof openDateVal === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(openDateVal.trim())) {
        openingBalanceDate = openDateVal.trim();
      }
      const file = formData.get('file');
      if (file && typeof file === 'object' && 'arrayBuffer' in file) {
        const ab = await file.arrayBuffer();
        rawCsvInput = Buffer.from(ab);
      } else {
        const csvTextVal = formData.get('csvText');
        if (typeof csvTextVal === 'string') {
          rawCsvInput = csvTextVal;
        }
      }
    } else {
      const body: unknown = await request.json();
      const parsed = nordnetImportRequestSchema.parse(body);
      mode = parsed.mode;
      defaultAccountId = parsed.defaultAccountId;
      openingBalanceDate = parsed.openingBalanceDate;
      accountMapping = parsed.accountMapping;
      explicitRows = parsed.rows;
      if (parsed.csvBase64) {
        rawCsvInput = Buffer.from(parsed.csvBase64, 'base64');
      } else if (parsed.csvText !== undefined) {
        rawCsvInput = parsed.csvText;
      }
    }

    if (mode === 'preview') {
      const rawPreview = parseNordnetCsv(rawCsvInput, {
        accounts,
        companies,
        existingTransactions,
        defaultAccountId,
        openingBalanceDate,
        accountMapping,
      });
      const enriched = await enrichAndRededuplicatePreview(
        rawPreview,
        existingTransactions,
        existingCompanyTickers
      );
      return NextResponse.json({
        mode: 'preview',
        ...enriched,
      });
    }

    // Commit mode: respect client-edited tickers/asset_type/rawSecurity/lastPrice in `rows`
    let rowsToCommit: CommitRowWithMetadata[] = [];
    let duplicateCount = 0;
    let skippedCount = 0;

    if (explicitRows && explicitRows.length > 0) {
      rowsToCommit = explicitRows;
    } else {
      const rawPreview = parseNordnetCsv(rawCsvInput, {
        accounts,
        companies,
        existingTransactions,
        defaultAccountId,
        openingBalanceDate,
        accountMapping,
      });
      const enriched = await enrichAndRededuplicatePreview(
        rawPreview,
        existingTransactions,
        existingCompanyTickers
      );
      rowsToCommit = enriched.newRows.map((row) => ({
        ...row.transaction,
        asset_type: row.assetType,
        rawSecurity: row.rawSecurity,
        lastPrice: row.lastPrice,
      }));
      duplicateCount = enriched.duplicates.length;
      skippedCount = enriched.skipped.length;
    }

    // Index metadata per ticker before committing transactions
    const rowMetaByTicker = new Map<
      string,
      { assetType?: AssetType; rawSecurity?: string; lastPrice?: number }
    >();
    for (const r of rowsToCommit) {
      const t = r.ticker.trim().toUpperCase();
      if (!t || t === 'CASH') continue;
      if (!rowMetaByTicker.has(t)) {
        rowMetaByTicker.set(t, {
          assetType: r.asset_type,
          rawSecurity: r.rawSecurity,
          lastPrice: r.lastPrice,
        });
      }
    }

    const sortedRows = [...rowsToCommit].sort((a, b) => a.date.localeCompare(b.date));
    const committed: Transaction[] = [];
    let replacedOpeningBalancesCount = 0;

    for (const row of sortedRows) {
      const normalizedTicker = row.ticker.trim().toUpperCase();
      // #18: Idempotent opening_balance — atomically replace any existing opening_balance for (account_id, ticker)
      // so re-importing Nordnet Holdings NEVER doubles shares!
      if (row.type === 'opening_balance' && normalizedTicker !== 'CASH') {
        replacedOpeningBalancesCount += await removeOpeningBalancesForAccountTicker(
          row.account_id,
          normalizedTicker,
          dataDir.dir
        );
      }

      const res = await appendTransaction(
        {
          date: row.date,
          account_id: row.account_id,
          ticker: normalizedTicker,
          type: row.type,
          shares: row.shares,
          price: row.price,
          currency: row.currency,
          fx_rate: row.fx_rate,
          fee: row.fee,
          note: row.note,
          withholding_tax_pct: row.withholding_tax_pct,
          withholding_tax_amount: row.withholding_tax_amount,
          gross_amount: row.gross_amount,
          is_extraordinary: row.is_extraordinary,
        },
        dataDir.dir
      );
      committed.push(res.transaction);
    }

    // Auto-create missing company/fund folders for newly imported portfolio positions
    const importedStockTickers = Array.from(
      new Set(
        committed
          .map((tx) => tx.ticker.toUpperCase())
          .filter((t) => t && t !== 'CASH' && t !== 'UNKNOWN')
      )
    );
    const createdCompanies: string[] = [];

    for (const ticker of importedStockTickers) {
      if (existingCompanyTickers.has(ticker)) {
        // #27: Ensure existing watchlist company is promoted to portfolio upon import
        await promoteCompanyToPortfolioIfWatchlist(ticker, dataDir.dir);
        continue;
      }
      const sampleTx = committed.find((tx) => tx.ticker.toUpperCase() === ticker);
      const rowMeta = rowMetaByTicker.get(ticker);

      try {
        const lookup = await lookupCompany(ticker, Array.from(existingCompanyTickers));
        const comp = lookup.company;
        const resolvedAssetType: AssetType =
          rowMeta?.assetType ??
          comp?.asset_type ??
          (ticker.endsWith('.IR') ? 'index_fund' : 'equity');

        // Prefer real company/fund name over bare symbol (e.g. never "0P0001K6NJ.IR" when rawSecurity is known)
        const lookupName = comp?.name?.trim() || '';
        const fallbackName = rowMeta?.rawSecurity?.trim() || ticker;
        const finalName =
          lookupName && lookupName.toUpperCase() !== ticker ? lookupName : fallbackName;

        const seedPrice = lookup.quote?.price ?? rowMeta?.lastPrice ?? sampleTx?.price;
        const finalCurrency = comp?.currency || sampleTx?.currency || 'NOK';

        const createdBundle = await addCompany(
          {
            ticker,
            name: finalName,
            exchange: comp?.exchange || '',
            currency: finalCurrency,
            sector:
              comp?.sector && comp.sector !== 'Annet'
                ? comp.sector
                : resolvedAssetType === 'index_fund'
                  ? 'Indeksfond'
                  : 'Annet',
            country: comp?.country || 'Ukjent',
            status: 'portfolio',
            asset_type: resolvedAssetType,
            next_earnings_date: comp?.next_earnings_date,
            website: comp?.website,
            ir_url: comp?.ir_url,
            newsweb_issuer: comp?.newsweb_issuer,
            tags: [],
            current_price: seedPrice,
            baseline: lookup.baseline ?? undefined,
          },
          dataDir.dir
        );
        existingCompanyTickers.add(ticker);
        createdCompanies.push(ticker);

        // #24: Best-effort auto-detect dividend frequency from Yahoo dividend history
        if (resolvedAssetType !== 'index_fund') {
          try {
            const divHist = await getDividendMarketHistory(ticker, finalCurrency);
            if (divHist.events.length >= 2) {
              const inferredFreq = inferFrequencyFromEvents(divHist.events);
              await writeDividendsConfig(
                { ...createdBundle.dividends, frequency: inferredFreq },
                dataDir.dir
              );
            }
          } catch {
            // Non-fatal if offline or no dividend history
          }
        }
      } catch {
        // Safe minimal fallback if lookup or metadata fetch fails offline
        const resolvedAssetType: AssetType =
          rowMeta?.assetType ?? (ticker.endsWith('.IR') ? 'index_fund' : 'equity');
        try {
          await addCompany(
            {
              ticker,
              name: rowMeta?.rawSecurity?.trim() || ticker,
              exchange: '',
              currency: sampleTx?.currency || 'NOK',
              sector: resolvedAssetType === 'index_fund' ? 'Indeksfond' : 'Annet',
              country: 'Ukjent',
              status: 'portfolio',
              asset_type: resolvedAssetType,
              tags: [],
              current_price: rowMeta?.lastPrice ?? sampleTx?.price,
            },
            dataDir.dir
          );
          existingCompanyTickers.add(ticker);
          createdCompanies.push(ticker);
        } catch {
          // Ignore if already created concurrently
        }
      }
    }

    return NextResponse.json({
      mode: 'commit',
      importedCount: committed.length,
      replacedOpeningBalancesCount,
      duplicateCount,
      skippedCount,
      createdCompanies,
      transactions: committed,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
