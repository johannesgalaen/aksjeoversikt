import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  addCompany,
  appendValuationHistoryEntry,
  readValuation,
  readValuationHistory,
} from '../storage';
import { computeCompanyValuation, computeValuationDiff } from '../valuation';
import type { ValuationConfig, ValuationHistoryEntry } from '../types';

const createdDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'aksjeoversikt-valhist-'));
  createdDirs.push(dir);
  await fs.mkdir(path.join(dir, 'companies'), { recursive: true });
  return dir;
}

afterEach(async () => {
  while (createdDirs.length > 0) {
    const dir = createdDirs.pop();
    if (dir) await fs.rm(dir, { recursive: true, force: true });
  }
});

describe('valuation-history.yaml & computeValuationDiff', () => {
  it('loads demo-data valuation-history.yaml for EQNR.OL and MSFT, and returns [] cleanly when absent', async () => {
    const demoDir = path.resolve(process.cwd(), 'demo-data');

    const eqnrHist = await readValuationHistory('EQNR.OL', demoDir);
    expect(eqnrHist).toHaveLength(2);
    expect(eqnrHist[0].date >= eqnrHist[1].date).toBe(true);
    expect(eqnrHist[0].comment.length).toBeGreaterThan(10);

    const msftHist = await readValuationHistory('MSFT', demoDir);
    expect(msftHist).toHaveLength(1);

    // Backwards compatibility: companies without valuation-history.yaml return []
    const kogHist = await readValuationHistory('KOG.OL', demoDir);
    expect(kogHist).toEqual([]);

    // Diff between current EQNR valuation and latest historical snapshot detects real changes
    const currentEqnr = await readValuation('EQNR.OL', demoDir);
    expect(currentEqnr).not.toBeNull();
    const diffs = computeValuationDiff(currentEqnr!, eqnrHist[0].snapshot);
    expect(diffs.length).toBeGreaterThan(0);
    expect(diffs.some((d) => d.field === 'driver_model.scenarios.base.exit_multiple')).toBe(true);
    expect(diffs.some((d) => d.field === 'buy_below')).toBe(true);
  });

  it('supports round-trip appendValuationHistoryEntry and exact field diffing', async () => {
    const dir = await makeTempDir();
    const bundle = await addCompany(
      {
        ticker: 'CSU.TO',
        name: 'Constellation Software Inc.',
        exchange: 'TSX',
        currency: 'CAD',
        sector: 'Teknologi',
        country: 'Canada',
        status: 'watchlist',
        current_price: 4400,
        baseline: { eps: 160, fcf_per_share: 180 },
      },
      dir
    );

    // Initially no valuation-history.yaml exists -> backwards compatible empty array
    expect(await readValuationHistory('CSU.TO', dir)).toEqual([]);

    const summary = computeCompanyValuation(bundle.valuation, 4400);
    const entry1: ValuationHistoryEntry = {
      id: 'snap-1',
      date: '2026-10-01',
      comment: 'Første gjennomgang av CSU.TO',
      active_model: bundle.valuation.active_model,
      price_at_save: 4400,
      weighted_cagr_pct: summary.weightedCagrPct,
      bear_cagr_pct: summary.bearCagrPct,
      base_cagr_pct: summary.baseCagrPct,
      bull_cagr_pct: summary.bullCagrPct,
      dcf_intrinsic_value: summary.dcf.intrinsicValuePerShare,
      margin_of_safety_pct: summary.marginOfSafetyPct,
      snapshot: bundle.valuation,
    };

    const updatedValuation: ValuationConfig = {
      ...bundle.valuation,
      horizon_years: 5,
      buy_below: 4100,
      dcf_model: {
        ...bundle.valuation.dcf_model,
        discount_rate_pct: 9.0,
      },
    };

    const diff = computeValuationDiff(updatedValuation, bundle.valuation);
    expect(diff.map((d) => d.field)).toEqual([
      'horizon_years',
      'buy_below',
      'dcf_model.discount_rate_pct',
    ]);
    expect(diff[0]).toMatchObject({ previous: 4, current: 5, unit: 'år' });

    const savedList = await appendValuationHistoryEntry('CSU.TO', entry1, dir);
    expect(savedList).toHaveLength(1);
    const readBack = await readValuationHistory('CSU.TO', dir);
    expect(readBack).toHaveLength(1);
    expect(readBack[0].comment).toBe('Første gjennomgang av CSU.TO');
    expect(readBack[0].snapshot.currency).toBe('CAD');
  });
});
