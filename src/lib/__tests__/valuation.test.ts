import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readValuation } from '../storage';
import {
  computeCompanyValuation,
  computeDcfModel,
  computeDcfSensitivity,
  computeDriverModel,
  computeDriverSensitivity,
  computeTargetPriceModel,
  computeTriggerStatus,
  normalizeProbabilities,
} from '../valuation';
import type { ValuationConfig } from '../types';

const sampleConfig: ValuationConfig = {
  ticker: 'KOG.OL',
  currency: 'NOK',
  active_model: 'driver',
  horizon_years: 4,
  current_price_override: 362.5,
  buy_below: 310.0,
  sell_above: 430.0,
  baseline: {
    revenue_per_share: 72.4,
    eps: 11.4,
    fcf_per_share: 9.8,
    net_debt_per_share: -11.2,
    shares_millions: 880,
  },
  probabilities: {
    bear: 25,
    base: 50,
    bull: 25,
  },
  driver_model: {
    metric: 'eps',
    multiple_label: 'P/E',
    scenarios: {
      bear: {
        metric_cagr_pct: 9.0,
        buyback_pct: 0.0,
        dividend_yield_pct: 1.5,
        exit_multiple: 20.0,
      },
      base: {
        metric_cagr_pct: 16.5,
        buyback_pct: 0.0,
        dividend_yield_pct: 1.8,
        exit_multiple: 25.0,
      },
      bull: {
        metric_cagr_pct: 22.0,
        buyback_pct: 0.0,
        dividend_yield_pct: 2.0,
        exit_multiple: 29.0,
      },
    },
  },
  dcf_model: {
    fcf_per_share: 9.8,
    growth_years_1_5_pct: 17.5,
    discount_rate_pct: 9.5,
    terminal_growth_pct: 2.5,
    net_debt_per_share: -11.2,
  },
  target_price_model: {
    dividend_yield_pct: 1.8,
    scenarios: {
      bear: 320.0,
      base: 525.0,
      bull: 730.0,
    },
  },
};

describe('valuation models', () => {
  it('computes Fundamental Driver model (Bear/Base/Bull) and probability-weighted CAGR per company', () => {
    const driver = computeDriverModel(sampleConfig, 362.5);
    expect(driver.valid).toBe(true);

    // Base: 11.40 * (1.165)^4 * 25.0 = 524.99 NOK
    expect(driver.scenarios.base.targetPrice).toBeCloseTo(524.99, 1);
    expect(driver.scenarios.bear.targetPrice!).toBeLessThan(driver.scenarios.base.targetPrice!);
    expect(driver.scenarios.bull.targetPrice!).toBeGreaterThan(driver.scenarios.base.targetPrice!);

    // Weighted CAGR = 0.25*bear + 0.50*base + 0.25*bull
    const expectedWeighted =
      0.25 * driver.scenarios.bear.totalCagrPct! +
      0.5 * driver.scenarios.base.totalCagrPct! +
      0.25 * driver.scenarios.bull.totalCagrPct!;
    expect(driver.weightedCagrPct).toBeCloseTo(expectedWeighted, 1);
  });

  it('accounts for buybacks increasing per-share metric and dilution reducing it', () => {
    const withBuyback: ValuationConfig = {
      ...sampleConfig,
      driver_model: {
        ...sampleConfig.driver_model,
        scenarios: {
          ...sampleConfig.driver_model.scenarios,
          base: { ...sampleConfig.driver_model.scenarios.base, buyback_pct: 3.0 },
        },
      },
    };
    const withDilution: ValuationConfig = {
      ...sampleConfig,
      driver_model: {
        ...sampleConfig.driver_model,
        scenarios: {
          ...sampleConfig.driver_model.scenarios,
          base: { ...sampleConfig.driver_model.scenarios.base, buyback_pct: -3.0 },
        },
      },
    };

    const neutral = computeDriverModel(sampleConfig, 362.5);
    const buyback = computeDriverModel(withBuyback, 362.5);
    const dilution = computeDriverModel(withDilution, 362.5);

    expect(buyback.scenarios.base.targetPrice!).toBeGreaterThan(neutral.scenarios.base.targetPrice!);
    expect(dilution.scenarios.base.targetPrice!).toBeLessThan(neutral.scenarios.base.targetPrice!);
  });

  it('computes 2-stage DCF intrinsic value, margin of safety (%), net cash adjustment, and implied IRR', () => {
    const dcf = computeDcfModel(sampleConfig, 362.5);
    expect(dcf.valid).toBe(true);
    expect(dcf.intrinsicValuePerShare).not.toBeNull();

    // Negative net_debt_per_share (-11.20) means net cash adds +11.20 to equity value
    expect(dcf.intrinsicValuePerShare!).toBeCloseTo(dcf.enterpriseValuePerShare! + 11.2, 1);

    // Classic Margin of Safety = (Intrinsic - Price) / Intrinsic * 100
    const expectedMos = ((dcf.intrinsicValuePerShare! - 362.5) / dcf.intrinsicValuePerShare!) * 100;
    expect(dcf.marginOfSafetyPct).toBeCloseTo(expectedMos, 1);

    // Verify implied IRR: re-evaluating DCF at discount_rate = impliedIrrPct gives ~currentPrice
    expect(dcf.impliedIrrPct).not.toBeNull();
    const checkIrr = computeDcfModel(
      {
        ...sampleConfig,
        dcf_model: { ...sampleConfig.dcf_model, discount_rate_pct: dcf.impliedIrrPct! },
      },
      362.5
    );
    expect(checkIrr.intrinsicValuePerShare!).toBeCloseTo(362.5, 0);

    // Invalid guard when WACC <= terminal growth
    const invalidDcf = computeDcfModel(
      {
        ...sampleConfig,
        dcf_model: { ...sampleConfig.dcf_model, discount_rate_pct: 2.0, terminal_growth_pct: 2.5 },
      },
      362.5
    );
    expect(invalidDcf.valid).toBe(false);
    expect(invalidDcf.intrinsicValuePerShare).toBeNull();
  });

  it('computes Simple Target Price model and normalizes non-100 probabilities', () => {
    const tp = computeTargetPriceModel(sampleConfig, 362.5);
    expect(tp.valid).toBe(true);
    expect(tp.weightedTargetPrice).toBeCloseTo(0.25 * 320 + 0.5 * 525 + 0.25 * 730, 2);
    expect(tp.weightedCagrPct).not.toBeNull();

    const norm = normalizeProbabilities({ bear: 10, base: 20, bull: 10 });
    expect(norm.bear).toBeCloseTo(0.25, 5);
    expect(norm.base).toBeCloseTo(0.5, 5);
    expect(norm.bull).toBeCloseTo(0.25, 5);
  });

  it('determines triggerStatus correctly for buy_zone, sell_zone, and in_range', () => {
    expect(computeTriggerStatus(300, 310, 430).triggerStatus).toBe('buy_zone');
    expect(computeTriggerStatus(430, 310, 430).triggerStatus).toBe('sell_zone');
    expect(computeTriggerStatus(362.5, 310, 430).triggerStatus).toBe('in_range');
  });

  it('produces valid 5x5 sensitivity tables for both Driver and DCF models', () => {
    const driverSens = computeDriverSensitivity(sampleConfig, 362.5);
    expect(driverSens.rows).toHaveLength(5);
    expect(driverSens.cols).toHaveLength(5);
    expect(driverSens.cells).toHaveLength(5);
    expect(driverSens.cells[2][2].isBaseCell).toBe(true);
    expect(driverSens.cells[4][4].totalCagrPct!).toBeGreaterThan(
      driverSens.cells[0][0].totalCagrPct!
    );

    const dcfSens = computeDcfSensitivity(sampleConfig, 362.5);
    expect(dcfSens.rows).toHaveLength(5);
    expect(dcfSens.cols).toHaveLength(5);
    expect(dcfSens.cells[2][2].isBaseCell).toBe(true);
    // Lower WACC + higher terminal growth yields higher intrinsic value
    expect(dcfSens.cells[0][4].intrinsicValue!).toBeGreaterThan(
      dcfSens.cells[4][0].intrinsicValue!
    );
  });

  it('evaluates all 4 demo-data valuation files cleanly with realistic values', async () => {
    const demoDir = path.resolve(process.cwd(), 'demo-data');
    for (const ticker of ['EQNR.OL', 'EVO.ST', 'KOG.OL', 'MSFT']) {
      const cfg = await readValuation(ticker, demoDir);
      expect(cfg).not.toBeNull();
      const comp = computeCompanyValuation(cfg!);
      expect(comp.isEvaluated).toBe(true);
      expect(comp.weightedCagrPct).not.toBeNull();
      expect(comp.marginOfSafetyPct).not.toBeNull();
      expect(comp.driverSensitivity.cells).toHaveLength(5);
      expect(comp.dcfSensitivity.cells).toHaveLength(5);
    }
  });

  it('suppresses fake CAGR, MoS, intrinsic value, and buy/sell triggers for unevaluated companies (#10)', () => {
    const unevaluatedCfg: ValuationConfig = {
      ...sampleConfig,
      is_evaluated: false,
      buy_below: 400, // Even if a price is below buy_below, unevaluated must NOT fire buy_zone
    };

    const compFalse = computeCompanyValuation(unevaluatedCfg, 362.5);
    expect(compFalse.isEvaluated).toBe(false);
    expect(compFalse.weightedCagrPct).toBeNull();
    expect(compFalse.bearCagrPct).toBeNull();
    expect(compFalse.baseCagrPct).toBeNull();
    expect(compFalse.bullCagrPct).toBeNull();
    expect(compFalse.marginOfSafetyPct).toBeNull();
    expect(compFalse.intrinsicValue).toBeNull();
    expect(compFalse.buyBelow).toBeNull();
    expect(compFalse.sellAbove).toBeNull();
    expect(compFalse.distanceToBuyPct).toBeNull();
    expect(compFalse.distanceToSellPct).toBeNull();
    expect(compFalse.triggerStatus).toBe('in_range');

    // Legacy file with undefined is_evaluated and NO history -> treated as unevaluated
    const legacyNoHistory = computeCompanyValuation(
      { ...sampleConfig, is_evaluated: undefined },
      362.5,
      { hasHistory: false }
    );
    expect(legacyNoHistory.isEvaluated).toBe(false);
    expect(legacyNoHistory.weightedCagrPct).toBeNull();

    // Legacy file with undefined is_evaluated AND valuation-history entries -> treated as evaluated
    const legacyWithHistory = computeCompanyValuation(
      { ...sampleConfig, is_evaluated: undefined },
      362.5,
      { hasHistory: true }
    );
    expect(legacyWithHistory.isEvaluated).toBe(true);
    expect(legacyWithHistory.weightedCagrPct).not.toBeNull();

    // Explicit is_evaluated: true -> evaluated even without history
    const explicitEvaluated = computeCompanyValuation(
      { ...sampleConfig, is_evaluated: true },
      362.5,
      { hasHistory: false }
    );
    expect(explicitEvaluated.isEvaluated).toBe(true);
    expect(explicitEvaluated.weightedCagrPct).not.toBeNull();
    expect(explicitEvaluated.marginOfSafetyPct).not.toBeNull();
  });
});
