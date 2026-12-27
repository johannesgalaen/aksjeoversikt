import type {
  DcfModelResult,
  DcfSensitivityCell,
  DcfSensitivityTable,
  DriverModelResult,
  DriverScenario,
  DriverSensitivityCell,
  DriverSensitivityTable,
  ScenarioKey,
  ScenarioValuationResult,
  TargetPriceModelResult,
  TriggerStatus,
  ValuationComputation,
  ValuationConfig,
  ValuationDiffItem,
  ValuationProbabilities,
} from './types';

function roundTo(value: number, decimals: number): number {
  const factor = Math.pow(10, decimals);
  return Math.round(value * factor) / factor;
}

export function normalizeProbabilities(probs: ValuationProbabilities): {
  bear: number;
  base: number;
  bull: number;
} {
  const bear = Math.max(0, probs.bear);
  const base = Math.max(0, probs.base);
  const bull = Math.max(0, probs.bull);
  const total = bear + base + bull;

  if (total <= 0) {
    return { bear: 0.25, base: 0.5, bull: 0.25 };
  }
  return {
    bear: bear / total,
    base: base / total,
    bull: bull / total,
  };
}

function computeCompoundTotalCagr(
  targetPrice: number,
  currentPrice: number,
  horizonYears: number,
  dividendYieldPct: number
): { priceCagrPct: number | null; totalCagrPct: number | null; upsidePct: number | null } {
  if (currentPrice <= 0 || horizonYears <= 0 || targetPrice <= 0) {
    return {
      priceCagrPct: null,
      totalCagrPct: null,
      upsidePct: currentPrice > 0 ? roundTo(((targetPrice - currentPrice) / currentPrice) * 100, 2) : null,
    };
  }

  const priceCagr = Math.pow(targetPrice / currentPrice, 1 / horizonYears) - 1;
  const divYield = dividendYieldPct / 100;
  const totalCagr = (1 + priceCagr) * (1 + divYield) - 1;
  const upsidePct = ((targetPrice - currentPrice) / currentPrice) * 100;

  return {
    priceCagrPct: roundTo(priceCagr * 100, 2),
    totalCagrPct: roundTo(totalCagr * 100, 2),
    upsidePct: roundTo(upsidePct, 2),
  };
}

function computeDriverScenario(
  scenarioKey: ScenarioKey,
  scenario: DriverScenario,
  baselineMetric: number | null,
  currentPrice: number | null,
  horizonYears: number
): ScenarioValuationResult {
  if (baselineMetric === null || baselineMetric <= 0 || horizonYears <= 0) {
    return {
      scenario: scenarioKey,
      projectedMetric: null,
      targetPrice: null,
      upsidePct: null,
      priceCagrPct: null,
      dividendYieldPct: scenario.dividend_yield_pct,
      totalCagrPct: null,
    };
  }

  const g = scenario.metric_cagr_pct / 100;
  // Positive buyback_pct reduces share count by (1 - b) per year; negative = dilution.
  const b = scenario.buyback_pct / 100;
  const shareFactor = Math.max(0.25, 1 - b);
  const annualPerShareFactor = Math.max(0.05, (1 + g) / shareFactor);
  const projectedMetric = baselineMetric * Math.pow(annualPerShareFactor, horizonYears);
  const targetPrice = Math.max(0, projectedMetric * scenario.exit_multiple);

  if (currentPrice === null || currentPrice <= 0) {
    return {
      scenario: scenarioKey,
      projectedMetric: roundTo(projectedMetric, 2),
      targetPrice: roundTo(targetPrice, 2),
      upsidePct: null,
      priceCagrPct: null,
      dividendYieldPct: scenario.dividend_yield_pct,
      totalCagrPct: null,
    };
  }

  const { priceCagrPct, totalCagrPct, upsidePct } = computeCompoundTotalCagr(
    targetPrice,
    currentPrice,
    horizonYears,
    scenario.dividend_yield_pct
  );

  return {
    scenario: scenarioKey,
    projectedMetric: roundTo(projectedMetric, 2),
    targetPrice: roundTo(targetPrice, 2),
    upsidePct,
    priceCagrPct,
    dividendYieldPct: scenario.dividend_yield_pct,
    totalCagrPct,
  };
}

export function computeDriverModel(
  config: ValuationConfig,
  currentPrice: number | null
): DriverModelResult {
  const metricKey = config.driver_model.metric;
  const baselineMetric = config.baseline[metricKey];
  const probs = normalizeProbabilities(config.probabilities);

  const bear = computeDriverScenario(
    'bear',
    config.driver_model.scenarios.bear,
    baselineMetric,
    currentPrice,
    config.horizon_years
  );
  const base = computeDriverScenario(
    'base',
    config.driver_model.scenarios.base,
    baselineMetric,
    currentPrice,
    config.horizon_years
  );
  const bull = computeDriverScenario(
    'bull',
    config.driver_model.scenarios.bull,
    baselineMetric,
    currentPrice,
    config.horizon_years
  );

  const hasTargets =
    bear.targetPrice !== null && base.targetPrice !== null && bull.targetPrice !== null;
  const hasCagrs =
    bear.totalCagrPct !== null && base.totalCagrPct !== null && bull.totalCagrPct !== null;

  const weightedTargetPrice = hasTargets
    ? roundTo(
        probs.bear * bear.targetPrice! +
          probs.base * base.targetPrice! +
          probs.bull * bull.targetPrice!,
        2
      )
    : null;

  const weightedCagrPct = hasCagrs
    ? roundTo(
        probs.bear * bear.totalCagrPct! +
          probs.base * base.totalCagrPct! +
          probs.bull * bull.totalCagrPct!,
        2
      )
    : null;

  return {
    valid: baselineMetric !== null && baselineMetric > 0 && currentPrice !== null && currentPrice > 0,
    metric: metricKey,
    multipleLabel: config.driver_model.multiple_label,
    baselineMetric,
    scenarios: { bear, base, bull },
    weightedTargetPrice,
    weightedCagrPct,
  };
}

function evaluateDcfIntrinsicValue(
  fcf0: number,
  growth1To5: number,
  discountRate: number,
  terminalGrowth: number,
  netDebtPerShare: number
): {
  pvStage1: number;
  pvTerminal: number;
  enterpriseValuePerShare: number;
  intrinsicValuePerShare: number;
} | null {
  if (fcf0 <= 0 || discountRate <= terminalGrowth) {
    return null;
  }

  let pvStage1 = 0;
  let fcf = fcf0;
  for (let year = 1; year <= 5; year += 1) {
    fcf = fcf * (1 + growth1To5);
    pvStage1 += fcf / Math.pow(1 + discountRate, year);
  }

  const fcfYear6 = fcf * (1 + terminalGrowth);
  const terminalValue = fcfYear6 / (discountRate - terminalGrowth);
  const pvTerminal = terminalValue / Math.pow(1 + discountRate, 5);
  const enterpriseValuePerShare = pvStage1 + pvTerminal;
  // Negative net_debt_per_share represents net cash and adds to equity value.
  const intrinsicValuePerShare = enterpriseValuePerShare - netDebtPerShare;

  return {
    pvStage1,
    pvTerminal,
    enterpriseValuePerShare,
    intrinsicValuePerShare,
  };
}

function solveDcfImpliedIrr(
  fcf0: number,
  growth1To5: number,
  terminalGrowth: number,
  netDebtPerShare: number,
  currentPrice: number
): number | null {
  if (fcf0 <= 0 || currentPrice <= 0) {
    return null;
  }

  let low = Math.max(terminalGrowth + 0.002, 0.005);
  let high = 1.5;

  const valAtLow = evaluateDcfIntrinsicValue(fcf0, growth1To5, low, terminalGrowth, netDebtPerShare);
  const valAtHigh = evaluateDcfIntrinsicValue(fcf0, growth1To5, high, terminalGrowth, netDebtPerShare);

  if (!valAtLow || !valAtHigh) {
    return null;
  }
  if (valAtLow.intrinsicValuePerShare < currentPrice) {
    return roundTo(low * 100, 2);
  }
  if (valAtHigh.intrinsicValuePerShare > currentPrice) {
    return roundTo(high * 100, 2);
  }

  for (let i = 0; i < 64; i += 1) {
    const mid = (low + high) / 2;
    const res = evaluateDcfIntrinsicValue(fcf0, growth1To5, mid, terminalGrowth, netDebtPerShare);
    if (!res) break;
    if (res.intrinsicValuePerShare > currentPrice) {
      low = mid;
    } else {
      high = mid;
    }
  }

  return roundTo(((low + high) / 2) * 100, 2);
}

export function computeDcfModel(
  config: ValuationConfig,
  currentPrice: number | null
): DcfModelResult {
  const fcfPerShare = config.dcf_model.fcf_per_share ?? config.baseline.fcf_per_share;
  const g5 = config.dcf_model.growth_years_1_5_pct / 100;
  const r = config.dcf_model.discount_rate_pct / 100;
  const gT = config.dcf_model.terminal_growth_pct / 100;
  const netDebt = config.dcf_model.net_debt_per_share;

  if (fcfPerShare === null || fcfPerShare <= 0 || r <= gT) {
    return {
      valid: false,
      fcfPerShare,
      pvStage1: null,
      pvTerminal: null,
      enterpriseValuePerShare: null,
      intrinsicValuePerShare: null,
      upsidePct: null,
      marginOfSafetyPct: null,
      impliedIrrPct: null,
    };
  }

  const evalRes = evaluateDcfIntrinsicValue(fcfPerShare, g5, r, gT, netDebt);
  if (!evalRes) {
    return {
      valid: false,
      fcfPerShare,
      pvStage1: null,
      pvTerminal: null,
      enterpriseValuePerShare: null,
      intrinsicValuePerShare: null,
      upsidePct: null,
      marginOfSafetyPct: null,
      impliedIrrPct: null,
    };
  }

  const intrinsicValue = evalRes.intrinsicValuePerShare;
  const upsidePct =
    currentPrice !== null && currentPrice > 0
      ? roundTo(((intrinsicValue - currentPrice) / currentPrice) * 100, 2)
      : null;

  // Classic Margin of Safety = (Intrinsic Value - Current Price) / Intrinsic Value
  const marginOfSafetyPct =
    currentPrice !== null && currentPrice > 0
      ? intrinsicValue > 0
        ? roundTo(((intrinsicValue - currentPrice) / intrinsicValue) * 100, 2)
        : -100
      : null;

  const impliedIrrPct =
    currentPrice !== null && currentPrice > 0
      ? solveDcfImpliedIrr(fcfPerShare, g5, gT, netDebt, currentPrice)
      : null;

  return {
    valid: true,
    fcfPerShare,
    pvStage1: roundTo(evalRes.pvStage1, 2),
    pvTerminal: roundTo(evalRes.pvTerminal, 2),
    enterpriseValuePerShare: roundTo(evalRes.enterpriseValuePerShare, 2),
    intrinsicValuePerShare: roundTo(intrinsicValue, 2),
    upsidePct,
    marginOfSafetyPct,
    impliedIrrPct,
  };
}

export function computeTargetPriceModel(
  config: ValuationConfig,
  currentPrice: number | null
): TargetPriceModelResult {
  const probs = normalizeProbabilities(config.probabilities);
  const divYield = config.target_price_model.dividend_yield_pct;

  const buildScenario = (scenario: ScenarioKey): ScenarioValuationResult => {
    const targetPrice = config.target_price_model.scenarios[scenario];
    if (targetPrice === null || targetPrice <= 0) {
      return {
        scenario,
        projectedMetric: null,
        targetPrice: null,
        upsidePct: null,
        priceCagrPct: null,
        dividendYieldPct: divYield,
        totalCagrPct: null,
      };
    }

    if (currentPrice === null || currentPrice <= 0) {
      return {
        scenario,
        projectedMetric: null,
        targetPrice: roundTo(targetPrice, 2),
        upsidePct: null,
        priceCagrPct: null,
        dividendYieldPct: divYield,
        totalCagrPct: null,
      };
    }

    const { priceCagrPct, totalCagrPct, upsidePct } = computeCompoundTotalCagr(
      targetPrice,
      currentPrice,
      config.horizon_years,
      divYield
    );

    return {
      scenario,
      projectedMetric: null,
      targetPrice: roundTo(targetPrice, 2),
      upsidePct,
      priceCagrPct,
      dividendYieldPct: divYield,
      totalCagrPct,
    };
  };

  const bear = buildScenario('bear');
  const base = buildScenario('base');
  const bull = buildScenario('bull');

  const hasTargets =
    bear.targetPrice !== null && base.targetPrice !== null && bull.targetPrice !== null;
  const hasCagrs =
    bear.totalCagrPct !== null && base.totalCagrPct !== null && bull.totalCagrPct !== null;

  const weightedTargetPrice = hasTargets
    ? roundTo(
        probs.bear * bear.targetPrice! +
          probs.base * base.targetPrice! +
          probs.bull * bull.targetPrice!,
        2
      )
    : null;

  const weightedCagrPct = hasCagrs
    ? roundTo(
        probs.bear * bear.totalCagrPct! +
          probs.base * base.totalCagrPct! +
          probs.bull * bull.totalCagrPct!,
        2
      )
    : null;

  return {
    valid: hasTargets && currentPrice !== null && currentPrice > 0,
    scenarios: { bear, base, bull },
    weightedTargetPrice,
    weightedCagrPct,
  };
}

export function computeDriverSensitivity(
  config: ValuationConfig,
  currentPrice: number | null
): DriverSensitivityTable {
  const baseScenario = config.driver_model.scenarios.base;
  const baselineMetric = config.baseline[config.driver_model.metric];
  const growthDeltas = [-4, -2, 0, 2, 4];
  const multipleFactors = [0.8, 0.9, 1.0, 1.1, 1.2];

  const rows = growthDeltas.map((delta) => roundTo(baseScenario.metric_cagr_pct + delta, 1));
  const cols = multipleFactors.map((factor) =>
    roundTo(Math.max(1, baseScenario.exit_multiple * factor), 1)
  );

  const cells: DriverSensitivityCell[][] = rows.map((rowGrowth, rIdx) =>
    cols.map((colMultiple, cIdx) => {
      const scenarioRes = computeDriverScenario(
        'base',
        {
          ...baseScenario,
          metric_cagr_pct: rowGrowth,
          exit_multiple: colMultiple,
        },
        baselineMetric,
        currentPrice,
        config.horizon_years
      );

      return {
        rowMetricCagrPct: rowGrowth,
        colExitMultiple: colMultiple,
        targetPrice: scenarioRes.targetPrice,
        totalCagrPct: scenarioRes.totalCagrPct,
        isBaseCell: rIdx === 2 && cIdx === 2,
      };
    })
  );

  return {
    rowLabel: 'Vekst (CAGR %)',
    colLabel: `Sluttmultippel (${config.driver_model.multiple_label})`,
    rows,
    cols,
    cells,
  };
}

export function computeDcfSensitivity(
  config: ValuationConfig,
  currentPrice: number | null
): DcfSensitivityTable {
  const fcfPerShare = config.dcf_model.fcf_per_share ?? config.baseline.fcf_per_share;
  const g5 = config.dcf_model.growth_years_1_5_pct / 100;
  const baseWacc = config.dcf_model.discount_rate_pct;
  const baseTerm = config.dcf_model.terminal_growth_pct;
  const netDebt = config.dcf_model.net_debt_per_share;

  const waccDeltas = [-2, -1, 0, 1, 2];
  const termDeltas = [-1.0, -0.5, 0, 0.5, 1.0];

  const rows = waccDeltas.map((delta) => roundTo(Math.max(2, baseWacc + delta), 1));
  const cols = termDeltas.map((delta) => roundTo(baseTerm + delta, 1));

  const cells: DcfSensitivityCell[][] = rows.map((rowWacc, rIdx) =>
    cols.map((colTerm, cIdx) => {
      if (fcfPerShare === null || fcfPerShare <= 0 || rowWacc <= colTerm) {
        return {
          rowDiscountRatePct: rowWacc,
          colTerminalGrowthPct: colTerm,
          intrinsicValue: null,
          marginOfSafetyPct: null,
          upsidePct: null,
          isBaseCell: rIdx === 2 && cIdx === 2,
        };
      }

      const evalRes = evaluateDcfIntrinsicValue(
        fcfPerShare,
        g5,
        rowWacc / 100,
        colTerm / 100,
        netDebt
      );

      if (!evalRes) {
        return {
          rowDiscountRatePct: rowWacc,
          colTerminalGrowthPct: colTerm,
          intrinsicValue: null,
          marginOfSafetyPct: null,
          upsidePct: null,
          isBaseCell: rIdx === 2 && cIdx === 2,
        };
      }

      const intrinsic = roundTo(evalRes.intrinsicValuePerShare, 2);
      const upsidePct =
        currentPrice !== null && currentPrice > 0
          ? roundTo(((intrinsic - currentPrice) / currentPrice) * 100, 2)
          : null;
      const marginOfSafetyPct =
        currentPrice !== null && currentPrice > 0
          ? intrinsic > 0
            ? roundTo(((intrinsic - currentPrice) / intrinsic) * 100, 2)
            : -100
          : null;

      return {
        rowDiscountRatePct: rowWacc,
        colTerminalGrowthPct: colTerm,
        intrinsicValue: intrinsic,
        marginOfSafetyPct,
        upsidePct,
        isBaseCell: rIdx === 2 && cIdx === 2,
      };
    })
  );

  return {
    rowLabel: 'Avkastningskrav / WACC (%)',
    colLabel: 'Terminalvekst (%)',
    rows,
    cols,
    cells,
  };
}

export function computeTriggerStatus(
  currentPrice: number | null,
  buyBelow: number | null,
  sellAbove: number | null
): {
  triggerStatus: TriggerStatus;
  distanceToBuyPct: number | null;
  distanceToSellPct: number | null;
} {
  if (currentPrice === null || currentPrice <= 0) {
    return {
      triggerStatus: 'in_range',
      distanceToBuyPct: null,
      distanceToSellPct: null,
    };
  }

  const distanceToBuyPct =
    buyBelow !== null && buyBelow > 0
      ? roundTo(((currentPrice - buyBelow) / buyBelow) * 100, 2)
      : null;

  const distanceToSellPct =
    sellAbove !== null && sellAbove > 0
      ? roundTo(((sellAbove - currentPrice) / currentPrice) * 100, 2)
      : null;

  if (buyBelow !== null && currentPrice <= buyBelow) {
    return { triggerStatus: 'buy_zone', distanceToBuyPct, distanceToSellPct };
  }
  if (sellAbove !== null && currentPrice >= sellAbove) {
    return { triggerStatus: 'sell_zone', distanceToBuyPct, distanceToSellPct };
  }
  return { triggerStatus: 'in_range', distanceToBuyPct, distanceToSellPct };
}

export interface ComputeValuationOptions {
  hasHistory?: boolean;
}

/**
 * Evaluates all 3 valuation models for a SINGLE company.
 * INVARIANT: Probability-weighted CAGR is strictly per-company — never aggregated across a portfolio.
 * INVARIANT (#10): Before a company has been explicitly evaluated (`is_evaluated: true` or saved history),
 * suppress placeholder Bear/Base/Bull CAGRs, weighted CAGR, margin of safety, and buy/sell triggers.
 */
export function computeCompanyValuation(
  config: ValuationConfig,
  livePrice?: number | null,
  options?: ComputeValuationOptions
): ValuationComputation {
  const effectivePrice =
    livePrice !== undefined && livePrice !== null && livePrice > 0
      ? livePrice
      : config.current_price_override;

  const isEvaluated =
    config.is_evaluated === true ||
    (config.is_evaluated === undefined && Boolean(options?.hasHistory));

  const normalizedProbabilities = normalizeProbabilities(config.probabilities);
  const driver = computeDriverModel(config, effectivePrice);
  const dcf = computeDcfModel(config, effectivePrice);
  const targetPrice = computeTargetPriceModel(config, effectivePrice);

  let weightedCagrPct: number | null = null;
  let bearCagrPct: number | null = null;
  let baseCagrPct: number | null = null;
  let bullCagrPct: number | null = null;
  let marginOfSafetyPct: number | null = null;
  let intrinsicValue: number | null = null;
  let triggerStatus: TriggerStatus = 'in_range';
  let buyBelow: number | null = null;
  let sellAbove: number | null = null;
  let distanceToBuyPct: number | null = null;
  let distanceToSellPct: number | null = null;

  if (isEvaluated) {
    if (config.active_model === 'driver') {
      weightedCagrPct = driver.weightedCagrPct;
      bearCagrPct = driver.scenarios.bear.totalCagrPct;
      baseCagrPct = driver.scenarios.base.totalCagrPct;
      bullCagrPct = driver.scenarios.bull.totalCagrPct;
    } else if (config.active_model === 'target_price') {
      weightedCagrPct = targetPrice.weightedCagrPct;
      bearCagrPct = targetPrice.scenarios.bear.totalCagrPct;
      baseCagrPct = targetPrice.scenarios.base.totalCagrPct;
      bullCagrPct = targetPrice.scenarios.bull.totalCagrPct;
    } else {
      weightedCagrPct = dcf.impliedIrrPct;
    }

    // Margin of Safety (%) primarily from DCF; fallback to discounted base target at WACC if DCF unavailable.
    marginOfSafetyPct = dcf.marginOfSafetyPct;
    intrinsicValue = dcf.intrinsicValuePerShare;

    if (marginOfSafetyPct === null && effectivePrice !== null && effectivePrice > 0) {
      const activeTarget =
        config.active_model === 'target_price'
          ? targetPrice.weightedTargetPrice
          : driver.weightedTargetPrice;
      if (activeTarget !== null && activeTarget > 0) {
        const discountFactor = Math.pow(
          1 + config.dcf_model.discount_rate_pct / 100,
          config.horizon_years
        );
        const pvTarget = activeTarget / discountFactor;
        intrinsicValue = roundTo(pvTarget, 2);
        marginOfSafetyPct = roundTo(((pvTarget - effectivePrice) / pvTarget) * 100, 2);
      }
    }

    buyBelow = config.buy_below;
    sellAbove = config.sell_above;
    const triggers = computeTriggerStatus(effectivePrice, buyBelow, sellAbove);
    triggerStatus = triggers.triggerStatus;
    distanceToBuyPct = triggers.distanceToBuyPct;
    distanceToSellPct = triggers.distanceToSellPct;
  }

  const driverSensitivity = computeDriverSensitivity(config, effectivePrice);
  const dcfSensitivity = computeDcfSensitivity(config, effectivePrice);

  return {
    ticker: config.ticker,
    currency: config.currency,
    currentPrice: effectivePrice,
    horizonYears: config.horizon_years,
    activeModel: config.active_model,
    isEvaluated,
    normalizedProbabilities,
    driver,
    dcf,
    targetPrice,
    weightedCagrPct,
    bearCagrPct,
    baseCagrPct,
    bullCagrPct,
    marginOfSafetyPct,
    intrinsicValue,
    triggerStatus,
    buyBelow,
    sellAbove,
    distanceToBuyPct,
    distanceToSellPct,
    driverSensitivity,
    dcfSensitivity,
  };
}

/**
 * Computes human-readable field-level differences between two valuation snapshots
 * for the Valuation History & Assumption Log ("Hva antok jeg sist?").
 */
export function computeValuationDiff(
  current: ValuationConfig,
  previous: ValuationConfig
): ValuationDiffItem[] {
  const diffs: ValuationDiffItem[] = [];

  const check = (
    field: string,
    label: string,
    prevVal: string | number | null,
    currVal: string | number | null,
    unit?: string
  ): void => {
    const equal =
      typeof prevVal === 'number' && typeof currVal === 'number'
        ? Math.abs(prevVal - currVal) < 1e-6
        : prevVal === currVal;
    if (!equal) {
      diffs.push({ field, label, previous: prevVal, current: currVal, unit });
    }
  };

  check('active_model', 'Aktiv modell', previous.active_model, current.active_model);
  check('horizon_years', 'Horisont', previous.horizon_years, current.horizon_years, 'år');
  check('buy_below', 'Kjøp under', previous.buy_below, current.buy_below, current.currency);
  check('sell_above', 'Selg over', previous.sell_above, current.sell_above, current.currency);

  check('probabilities.bear', 'Sannsynlighet Bear', previous.probabilities.bear, current.probabilities.bear, '%');
  check('probabilities.base', 'Sannsynlighet Base', previous.probabilities.base, current.probabilities.base, '%');
  check('probabilities.bull', 'Sannsynlighet Bull', previous.probabilities.bull, current.probabilities.bull, '%');

  check('baseline.eps', 'Start-EPS', previous.baseline.eps, current.baseline.eps, current.currency);
  check('baseline.fcf_per_share', 'Start-FCF/aksje', previous.baseline.fcf_per_share, current.baseline.fcf_per_share, current.currency);
  check('baseline.revenue_per_share', 'Start-omsetning/aksje', previous.baseline.revenue_per_share, current.baseline.revenue_per_share, current.currency);
  check('baseline.net_debt_per_share', 'Netto gjeld/aksje', previous.baseline.net_debt_per_share, current.baseline.net_debt_per_share, current.currency);

  check('driver_model.metric', 'Driver-metrikk', previous.driver_model.metric, current.driver_model.metric);

  const scenarioLabels: Array<{ key: ScenarioKey; title: string }> = [
    { key: 'bear', title: 'Bear' },
    { key: 'base', title: 'Base' },
    { key: 'bull', title: 'Bull' },
  ];

  for (const { key, title } of scenarioLabels) {
    const p = previous.driver_model.scenarios[key];
    const c = current.driver_model.scenarios[key];
    check(`driver_model.scenarios.${key}.metric_cagr_pct`, `${title} vekst`, p.metric_cagr_pct, c.metric_cagr_pct, '%');
    check(`driver_model.scenarios.${key}.buyback_pct`, `${title} tilbakekjøp`, p.buyback_pct, c.buyback_pct, '%');
    check(`driver_model.scenarios.${key}.dividend_yield_pct`, `${title} utbytteyield`, p.dividend_yield_pct, c.dividend_yield_pct, '%');
    check(`driver_model.scenarios.${key}.exit_multiple`, `${title} sluttmultippel`, p.exit_multiple, c.exit_multiple, 'x');
  }

  check('dcf_model.fcf_per_share', 'DCF FCF/aksje', previous.dcf_model.fcf_per_share, current.dcf_model.fcf_per_share, current.currency);
  check('dcf_model.growth_years_1_5_pct', 'DCF 5-års vekst', previous.dcf_model.growth_years_1_5_pct, current.dcf_model.growth_years_1_5_pct, '%');
  check('dcf_model.discount_rate_pct', 'DCF WACC', previous.dcf_model.discount_rate_pct, current.dcf_model.discount_rate_pct, '%');
  check('dcf_model.terminal_growth_pct', 'DCF terminalvekst', previous.dcf_model.terminal_growth_pct, current.dcf_model.terminal_growth_pct, '%');
  check('dcf_model.net_debt_per_share', 'DCF netto gjeld/aksje', previous.dcf_model.net_debt_per_share, current.dcf_model.net_debt_per_share, current.currency);

  check('target_price_model.dividend_yield_pct', 'Målpris utbytteyield', previous.target_price_model.dividend_yield_pct, current.target_price_model.dividend_yield_pct, '%');
  check('target_price_model.scenarios.bear', 'Målpris Bear', previous.target_price_model.scenarios.bear, current.target_price_model.scenarios.bear, current.currency);
  check('target_price_model.scenarios.base', 'Målpris Base', previous.target_price_model.scenarios.base, current.target_price_model.scenarios.base, current.currency);
  check('target_price_model.scenarios.bull', 'Målpris Bull', previous.target_price_model.scenarios.bull, current.target_price_model.scenarios.bull, current.currency);

  return diffs;
}
