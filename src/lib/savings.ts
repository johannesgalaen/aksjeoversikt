import type {
  Account,
  FxRatesResult,
  RateHistoryEntry,
  SavingsAccountMetrics,
  SavingsHealthIssue,
  Transaction,
} from './types';

export const BSU_YEARLY_LIMIT_NOK = 27_500;

function roundTo(value: number, decimals: number): number {
  const factor = Math.pow(10, decimals);
  return Math.round(value * factor) / factor;
}

function getFxRate(currency: string, fxRates: FxRatesResult): number {
  const code = currency.toUpperCase();
  if (code === 'NOK') return 1;
  return fxRates.rates[code] ?? 1;
}

function addDaysIso(dateIso: string, days: number): string {
  const d = new Date(`${dateIso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function toDateIso(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function daysDiffIso(fromIso: string, toIso: string): number {
  const a = new Date(`${fromIso}T00:00:00Z`).getTime();
  const b = new Date(`${toIso}T00:00:00Z`).getTime();
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.floor((b - a) / (24 * 60 * 60 * 1000));
}

/**
 * Daily compound interest rate matching annual effective rate r:
 * dailyRate = (1 + r)^(1/365) - 1
 */
export function dailyRateFromAnnualPct(annualRatePct: number): number {
  if (!Number.isFinite(annualRatePct) || annualRatePct <= 0) {
    return 0;
  }
  return Math.pow(1 + annualRatePct / 100, 1 / 365) - 1;
}

/**
 * Returns the effective annual interest rate (%) for a savings account on a specific date,
 * consulting sorted `rate_history` first and falling back to `interest_rate_pct`.
 */
export function getEffectiveRateForDate(account: Account, dateIso: string): number {
  const history = account.rate_history;
  if (history && history.length > 0) {
    const sorted = [...history].sort((a, b) => a.effective_date.localeCompare(b.effective_date));
    let matched: RateHistoryEntry | null = null;
    for (const entry of sorted) {
      if (entry.effective_date <= dateIso) {
        matched = entry;
      } else {
        break;
      }
    }
    if (matched) {
      return matched.rate_pct;
    }
    // If date is before first history entry, use earliest known rate or account fallback
    return account.interest_rate_pct ?? sorted[0].rate_pct;
  }
  return account.interest_rate_pct ?? 0;
}

function getTransactionCashAmount(tx: Transaction): number {
  const units = tx.shares > 0 ? tx.shares : 1;
  return units * tx.price * (tx.fx_rate > 0 ? tx.fx_rate : 1);
}

/**
 * Computes accrued interest (in NOK) on a savings account between `fromDateExclusive`
 * and `toDateInclusive`, accounting for mid-period deposits, withdrawals, and rate changes.
 * Strictly avoids double-counting any period already closed by an `interest` reconciliation.
 */
export function computeAccruedInterestForPeriod(params: {
  account: Account;
  transactions: Transaction[];
  fromDateExclusive: string;
  toDateInclusive: string;
  startingPrincipalNok: number;
  fxRateToNok: number;
}): number {
  const {
    account,
    transactions,
    fromDateExclusive,
    toDateInclusive,
    startingPrincipalNok,
    fxRateToNok,
  } = params;

  const spanDays = daysDiffIso(fromDateExclusive, toDateInclusive);
  if (spanDays <= 0 || spanDays > 3650) {
    return 0;
  }

  // Group flows by date strictly within (fromDateExclusive, toDateInclusive]
  const flowByDate = new Map<string, number>();
  for (const tx of transactions) {
    if (tx.date <= fromDateExclusive || tx.date > toDateInclusive) continue;
    const rawNok = getTransactionCashAmount(tx) * (tx.currency.toUpperCase() === 'NOK' ? 1 : fxRateToNok / (tx.fx_rate || 1));
    if (tx.type === 'deposit' || tx.type === 'opening_balance' || tx.type === 'interest') {
      flowByDate.set(tx.date, (flowByDate.get(tx.date) ?? 0) + rawNok);
    } else if (tx.type === 'withdrawal') {
      flowByDate.set(tx.date, (flowByDate.get(tx.date) ?? 0) - rawNok);
    }
  }

  let principal = Math.max(0, startingPrincipalNok);
  let accrued = 0;

  for (let d = 1; d <= spanDays; d += 1) {
    const dayIso = addDaysIso(fromDateExclusive, d);
    const flow = flowByDate.get(dayIso) ?? 0;
    if (flow !== 0) {
      principal = Math.max(0, principal + flow);
    }
    const ratePct = getEffectiveRateForDate(account, dayIso);
    const dailyRate = dailyRateFromAnnualPct(ratePct);
    const dayInterest = (principal + accrued) * dailyRate;
    accrued += dayInterest;
  }

  return roundTo(accrued, 2);
}

const MONTH_NAMES_NB = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mai',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Okt',
  'Nov',
  'Des',
];

export interface AutomaticSavingsInterestPayout {
  date: string; // YYYY-MM-DD (YYYY-MM-01 for high-yield, YYYY-01-01 for BSU)
  amountNok: number;
  note: string;
}

/**
 * Pure calculator for automatic savings interest payouts (#25):
 * - High-yield savings (`category === 'savings' && type !== 'BSU'`): monthly payout on `YYYY-MM-01`
 *   for every completed calendar month since `opening_date` / earliest transaction.
 * - BSU (`category === 'savings' && type === 'BSU'`): annual payout on `YYYY-01-01`
 *   for every completed calendar year strictly after `opening_date`.
 * Skips any payout date where an `interest` transaction already exists within +/- 5 days (100% idempotent).
 */
export function computeAutomaticSavingsInterestPayouts(params: {
  account: Account;
  transactions: Transaction[];
  referenceDate?: Date;
}): AutomaticSavingsInterestPayout[] {
  const { account, transactions, referenceDate = new Date() } = params;
  if (account.category !== 'savings') {
    return [];
  }

  const todayIso = toDateIso(referenceDate);
  const accountTxs = transactions
    .filter(
      (tx) =>
        tx.account_id === account.id &&
        (tx.type === 'opening_balance' ||
          tx.type === 'deposit' ||
          tx.type === 'withdrawal' ||
          tx.type === 'interest')
    )
    .sort((a, b) => a.date.localeCompare(b.date));

  const startIso = account.opening_date ?? accountTxs[0]?.date ?? null;
  if (!startIso || startIso >= todayIso) {
    return [];
  }

  const hasOpeningTx = accountTxs.some((tx) => tx.type === 'opening_balance');
  const runningTxs: Transaction[] = [...accountTxs];
  const existingInterestDates = runningTxs
    .filter((tx) => tx.type === 'interest')
    .map((tx) => tx.date);

  const hasInterestNear = (targetIso: string): boolean =>
    existingInterestDates.some((d) => Math.abs(daysDiffIso(d, targetIso)) <= 5);

  // Computes exact principal at `asOfDateIso` (inclusive) from either ledger or back-calculated from account.cash
  const principalAsOf = (asOfDateIso: string): number => {
    if (hasOpeningTx) {
      let sum = 0;
      for (const tx of runningTxs) {
        if (tx.date > asOfDateIso) continue;
        const amt = getTransactionCashAmount(tx);
        if (tx.type === 'withdrawal') sum -= amt;
        else sum += amt;
      }
      return Math.max(0, sum);
    }

    // Legacy account without explicit opening_balance tx: back out post-asOf flows from current account.cash
    let flowsAfter = 0;
    for (const tx of accountTxs) {
      if (tx.date <= asOfDateIso || tx.date > todayIso) continue;
      const amt = getTransactionCashAmount(tx);
      if (tx.type === 'withdrawal') flowsAfter -= amt;
      else flowsAfter += amt;
    }
    const newlyBookedBefore = runningTxs
      .slice(accountTxs.length)
      .filter((tx) => tx.date <= asOfDateIso)
      .reduce((acc, tx) => acc + getTransactionCashAmount(tx), 0);
    return Math.max(0, account.cash - flowsAfter + newlyBookedBefore);
  };

  const payouts: AutomaticSavingsInterestPayout[] = [];
  const isBsu = account.type.trim().toUpperCase() === 'BSU';

  if (isBsu) {
    const startYear = Number(startIso.slice(0, 4));
    const currentYear = Number(todayIso.slice(0, 4));

    for (let y = startYear; y < currentYear; y += 1) {
      const payoutDateIso = `${y + 1}-01-01`;
      if (payoutDateIso > todayIso || startIso >= payoutDateIso) continue;
      if (hasInterestNear(payoutDateIso)) continue;

      const yearStartIso = `${y}-01-01`;
      const fromDateExclusive =
        startIso > yearStartIso ? startIso : `${y - 1}-12-31`;
      const toDateInclusive = `${y}-12-31`;

      const startPrincipal = principalAsOf(fromDateExclusive);
      const interestNok = computeAccruedInterestForPeriod({
        account,
        transactions: runningTxs,
        fromDateExclusive,
        toDateInclusive,
        startingPrincipalNok: startPrincipal,
        fxRateToNok: 1,
      });

      if (interestNok >= 0.01) {
        const rounded = roundTo(interestNok, 2);
        const note = `Automatisk årlig BSU-rente (${y})`;
        payouts.push({ date: payoutDateIso, amountNok: rounded, note });
        existingInterestDates.push(payoutDateIso);
        runningTxs.push({
          id: `auto-int-${account.id}-${payoutDateIso}`,
          date: payoutDateIso,
          account_id: account.id,
          ticker: 'CASH',
          type: 'interest',
          shares: 1,
          price: rounded,
          currency: account.currency,
          fx_rate: 1,
          fee: 0,
          note,
        });
      }
    }

    return payouts;
  }

  // High-yield / regular savings account: monthly payout on 1st of next month
  let curYear = Number(startIso.slice(0, 4));
  let curMonth = Number(startIso.slice(5, 7)) - 1; // 0-indexed

  for (let guard = 0; guard < 180; guard += 1) {
    const nextMonthTotal = curYear * 12 + curMonth + 1;
    const nextYear = Math.floor(nextMonthTotal / 12);
    const nextMonthIdx = nextMonthTotal % 12;
    const payoutDateIso = `${nextYear}-${String(nextMonthIdx + 1).padStart(2, '0')}-01`;

    if (payoutDateIso > todayIso) {
      break;
    }

    if (!hasInterestNear(payoutDateIso)) {
      const monthStartIso = `${curYear}-${String(curMonth + 1).padStart(2, '0')}-01`;
      const fromDateExclusive =
        startIso > monthStartIso ? startIso : addDaysIso(monthStartIso, -1);
      const toDateInclusive = addDaysIso(payoutDateIso, -1);

      const startPrincipal = principalAsOf(fromDateExclusive);
      const interestNok = computeAccruedInterestForPeriod({
        account,
        transactions: runningTxs,
        fromDateExclusive,
        toDateInclusive,
        startingPrincipalNok: startPrincipal,
        fxRateToNok: 1,
      });

      if (interestNok >= 0.01) {
        const rounded = roundTo(interestNok, 2);
        const note = `Automatisk månedlig rente (${MONTH_NAMES_NB[curMonth]} ${curYear})`;
        payouts.push({ date: payoutDateIso, amountNok: rounded, note });
        existingInterestDates.push(payoutDateIso);
        runningTxs.push({
          id: `auto-int-${account.id}-${payoutDateIso}`,
          date: payoutDateIso,
          account_id: account.id,
          ticker: 'CASH',
          type: 'interest',
          shares: 1,
          price: rounded,
          currency: account.currency,
          fx_rate: 1,
          fee: 0,
          note,
        });
      }
    }

    curYear = nextYear;
    curMonth = nextMonthIdx;
  }

  return payouts;
}

/**
 * Computes full ledger reconciliation, daily accrued interest, BSU cap warnings,
 * and health check issues for a single savings account.
 */
export function computeSavingsAccountMetrics(
  account: Account,
  allTransactions: Transaction[],
  fxRates: FxRatesResult,
  referenceDate: Date = new Date()
): SavingsAccountMetrics {
  const todayIso = toDateIso(referenceDate);
  const currentYear = todayIso.slice(0, 4);
  const yearStartIso = `${currentYear}-01-01`;
  const fx = getFxRate(account.currency, fxRates);

  const accountTxs = allTransactions
    .filter(
      (tx) =>
        tx.account_id === account.id &&
        (tx.type === 'opening_balance' ||
          tx.type === 'deposit' ||
          tx.type === 'withdrawal' ||
          tx.type === 'interest')
    )
    .sort((a, b) => a.date.localeCompare(b.date));

  const effectiveBalanceNok = roundTo(account.cash * fx, 2);
  const currentRatePct = getEffectiveRateForDate(account, todayIso);

  // Reconstruct ledger balance if there is an opening_balance or transactions
  let calculatedBalanceNok: number | null = null;
  let paidInterestTotalNok = 0;
  let paidInterestYtdNok = 0;
  let ytdDepositsNok = 0;
  let lastInterestDate: string | null = null;

  if (accountTxs.length > 0) {
    let running = 0;
    for (const tx of accountTxs) {
      const amountNok = getTransactionCashAmount(tx);
      if (tx.type === 'opening_balance') {
        running += amountNok;
      } else if (tx.type === 'deposit') {
        running += amountNok;
        if (tx.date >= yearStartIso && tx.date <= todayIso) {
          ytdDepositsNok += amountNok;
        }
      } else if (tx.type === 'withdrawal') {
        running -= amountNok;
      } else if (tx.type === 'interest') {
        running += amountNok;
        paidInterestTotalNok += amountNok;
        if (tx.date >= yearStartIso && tx.date <= todayIso) {
          paidInterestYtdNok += amountNok;
        }
        if (!lastInterestDate || tx.date > lastInterestDate) {
          lastInterestDate = tx.date;
        }
      }
    }
    calculatedBalanceNok = roundTo(running, 2);
  }

  const lastReconciledDate =
    account.last_reconciled_date && lastInterestDate
      ? account.last_reconciled_date > lastInterestDate
        ? account.last_reconciled_date
        : lastInterestDate
      : account.last_reconciled_date ?? lastInterestDate ?? null;

  // Determine accrual start date: strictly AFTER last reconciliation / interest payout to avoid double-counting
  const accrualAnchorDate =
    lastReconciledDate ??
    account.opening_date ??
    accountTxs[0]?.date ??
    `${Number(currentYear) - 1}-12-31`;

  // Principal at accrualAnchorDate: back out deposits/withdrawals strictly after accrualAnchorDate
  let flowsAfterAnchorNok = 0;
  for (const tx of accountTxs) {
    if (tx.date <= accrualAnchorDate || tx.date > todayIso) continue;
    const amountNok = getTransactionCashAmount(tx);
    if (tx.type === 'deposit' || tx.type === 'opening_balance') {
      flowsAfterAnchorNok += amountNok;
    } else if (tx.type === 'withdrawal') {
      flowsAfterAnchorNok -= amountNok;
    }
  }
  const startingPrincipalAtAnchor = Math.max(0, effectiveBalanceNok - flowsAfterAnchorNok);

  const accruedInterestUnreconciledNok =
    accrualAnchorDate < todayIso
      ? computeAccruedInterestForPeriod({
          account,
          transactions: accountTxs,
          fromDateExclusive: accrualAnchorDate,
          toDateInclusive: todayIso,
          startingPrincipalNok: startingPrincipalAtAnchor,
          fxRateToNok: fx,
        })
      : 0;

  // YTD accrued + paid interest
  const ytdAnchor = accrualAnchorDate >= `${Number(currentYear) - 1}-12-31`
    ? accrualAnchorDate
    : `${Number(currentYear) - 1}-12-31`;

  let flowsAfterYtdAnchor = 0;
  for (const tx of accountTxs) {
    if (tx.date <= ytdAnchor || tx.date > todayIso) continue;
    const amountNok = getTransactionCashAmount(tx);
    if (tx.type === 'deposit' || tx.type === 'opening_balance') {
      flowsAfterYtdAnchor += amountNok;
    } else if (tx.type === 'withdrawal') {
      flowsAfterYtdAnchor -= amountNok;
    }
  }
  const ytdStartPrincipal = Math.max(0, effectiveBalanceNok - flowsAfterYtdAnchor);
  const accruedSinceYtdAnchor =
    ytdAnchor < todayIso
      ? computeAccruedInterestForPeriod({
          account,
          transactions: accountTxs,
          fromDateExclusive: ytdAnchor,
          toDateInclusive: todayIso,
          startingPrincipalNok: ytdStartPrincipal,
          fxRateToNok: fx,
        })
      : 0;

  const accruedInterestYtdNok = roundTo(paidInterestYtdNok + accruedSinceYtdAnchor, 2);
  const annualInterestRunRateNok = roundTo(
    (effectiveBalanceNok + accruedInterestUnreconciledNok) * (currentRatePct / 100),
    2
  );
  const dailyInterestNok = roundTo(
    (effectiveBalanceNok + accruedInterestUnreconciledNok) * dailyRateFromAnnualPct(currentRatePct),
    2
  );

  // Only flag balance mismatch if opening_balance exists in transactions (otherwise user hasn't migrated legacy cash yet)
  const hasOpeningTx = accountTxs.some((t) => t.type === 'opening_balance');
  const balanceMismatchNok =
    hasOpeningTx && calculatedBalanceNok !== null
      ? roundTo(effectiveBalanceNok - calculatedBalanceNok, 2)
      : 0;

  const isBsu = account.type.toUpperCase() === 'BSU';
  const bsuYearlyLimitWarning = isBsu && ytdDepositsNok > BSU_YEARLY_LIMIT_NOK;

  const healthIssues: SavingsHealthIssue[] = [];
  if (!account.opening_date && !hasOpeningTx) {
    healthIssues.push({
      type: 'missing_opening_date',
      severity: 'low',
      message: `${account.name} mangler startdato (opening_date) for presis renteberegning.`,
    });
  }
  if (currentRatePct <= 0) {
    healthIssues.push({
      type: 'missing_interest_rate',
      severity: 'medium',
      message: `${account.name} mangler registrert rentesats.`,
    });
  }
  if (Math.abs(balanceMismatchNok) >= 1) {
    healthIssues.push({
      type: 'balance_mismatch',
      severity: 'high',
      message: `${account.name} har avvik på ${balanceMismatchNok.toFixed(0)} kr mellom kontosaldo og transaksjonslogg.`,
    });
  }
  if (lastReconciledDate) {
    const daysSinceReconcile = daysDiffIso(lastReconciledDate, todayIso);
    if (daysSinceReconcile > 370) {
      healthIssues.push({
        type: 'needs_reconciliation',
        severity: 'medium',
        message: `${account.name} har ikke vært renteavstemt siden ${lastReconciledDate}.`,
      });
    }
  } else if (account.opening_date && daysDiffIso(account.opening_date, todayIso) > 370) {
    healthIssues.push({
      type: 'needs_reconciliation',
      severity: 'medium',
      message: `${account.name} har ikke registrert årsavstemming av renter ennå.`,
    });
  }
  if (bsuYearlyLimitWarning) {
    healthIssues.push({
      type: 'bsu_yearly_limit',
      severity: 'medium',
      message: `BSU-innskudd hittil i år (${Math.round(ytdDepositsNok)} kr) overstiger årlig grense på 27 500 kr.`,
    });
  }

  return {
    accountId: account.id,
    currentRatePct: roundTo(currentRatePct, 3),
    effectiveBalanceNok,
    calculatedBalanceNok,
    balanceMismatchNok,
    accruedInterestUnreconciledNok,
    accruedInterestYtdNok,
    paidInterestYtdNok: roundTo(paidInterestYtdNok, 2),
    paidInterestTotalNok: roundTo(paidInterestTotalNok, 2),
    annualInterestRunRateNok,
    dailyInterestNok,
    lastReconciledDate,
    ytdDepositsNok: roundTo(ytdDepositsNok, 2),
    bsuYearlyLimitWarning,
    healthIssues,
  };
}

export interface DailySavingsSnapshot {
  date: string;
  /** Total savings balance including unreconciled accrued interest */
  totalSavingsValueNok: number;
  /** Net external cash flow (deposit - withdrawal) strictly on this date */
  externalCashFlowNok: number;
}

/**
 * Replays savings balances + daily compound accrued interest across an ordered list of dates,
 * returning both total value AND exact external cash flows (`deposit` - `withdrawal`) per date
 * so Time-Weighted Return (TWR) guarantees 0% fake return from deposits/withdrawals.
 */
export function computeSavingsDailySeries(params: {
  savingsAccounts: Account[];
  transactions: Transaction[];
  dates: string[];
  fxRates: FxRatesResult;
}): Map<string, DailySavingsSnapshot> {
  const { savingsAccounts, transactions, dates, fxRates } = params;
  const result = new Map<string, DailySavingsSnapshot>();

  if (dates.length === 0 || savingsAccounts.length === 0) {
    return result;
  }

  const firstDate = dates[0];
  const lastDate = dates[dates.length - 1];

  // Track each account separately day-by-day across calendar days from firstDate to lastDate
  const perAccountDayValue = new Map<string, Map<string, number>>();
  const flowByDateTotal = new Map<string, number>();

  for (const acc of savingsAccounts) {
    const fx = getFxRate(acc.currency, fxRates);
    const accTxs = transactions
      .filter(
        (tx) =>
          tx.account_id === acc.id &&
          (tx.type === 'opening_balance' ||
            tx.type === 'deposit' ||
            tx.type === 'withdrawal' ||
            tx.type === 'interest')
      )
      .sort((a, b) => a.date.localeCompare(b.date));

    // Anchor principal at lastDate from current account.cash, then back out post-firstDate flows
    let flowsAfterFirst = 0;
    const flowMap = new Map<string, number>();
    const interestMap = new Map<string, number>();

    for (const tx of accTxs) {
      if (tx.date <= firstDate || tx.date > lastDate) continue;
      const amt = getTransactionCashAmount(tx);
      if (tx.type === 'deposit') {
        flowsAfterFirst += amt;
        flowMap.set(tx.date, (flowMap.get(tx.date) ?? 0) + amt);
        flowByDateTotal.set(tx.date, (flowByDateTotal.get(tx.date) ?? 0) + amt);
      } else if (tx.type === 'withdrawal') {
        flowsAfterFirst -= amt;
        flowMap.set(tx.date, (flowMap.get(tx.date) ?? 0) - amt);
        flowByDateTotal.set(tx.date, (flowByDateTotal.get(tx.date) ?? 0) - amt);
      } else if (tx.type === 'interest') {
        flowsAfterFirst += amt;
        interestMap.set(tx.date, (interestMap.get(tx.date) ?? 0) + amt);
      }
    }

    const currentPrincipalNok = acc.cash * fx;
    let principal = Math.max(0, currentPrincipalNok - flowsAfterFirst);
    let accrued = 0;

    const valByDay = new Map<string, number>();
    valByDay.set(firstDate, principal);

    const totalDays = Math.min(3650, Math.max(0, daysDiffIso(firstDate, lastDate)));
    for (let d = 1; d <= totalDays; d += 1) {
      const dayIso = addDaysIso(firstDate, d);
      const cf = flowMap.get(dayIso) ?? 0;
      if (cf !== 0) {
        principal = Math.max(0, principal + cf);
      }
      const paidInt = interestMap.get(dayIso) ?? 0;
      if (paidInt > 0) {
        // Reconciled bank interest replaces unreconciled accrued interest (no double-counting!)
        principal += paidInt;
        accrued = 0;
      } else {
        const ratePct = getEffectiveRateForDate(acc, dayIso);
        accrued += (principal + accrued) * dailyRateFromAnnualPct(ratePct);
      }
      valByDay.set(dayIso, principal + accrued);
    }

    perAccountDayValue.set(acc.id, valByDay);
  }

  // Collapse external cash flows falling on non-trading days (weekends/holidays) onto the next trading date in `dates`
  const sortedDates = [...dates].sort((a, b) => a.localeCompare(b));
  const externalFlowOnTradingDate = new Map<string, number>();

  for (const [cfDate, cfAmt] of flowByDateTotal.entries()) {
    // Find earliest trading date >= cfDate
    const targetDate = sortedDates.find((d) => d >= cfDate);
    if (targetDate) {
      externalFlowOnTradingDate.set(
        targetDate,
        (externalFlowOnTradingDate.get(targetDate) ?? 0) + cfAmt
      );
    }
  }

  for (const date of sortedDates) {
    let sumVal = 0;
    for (const valByDay of perAccountDayValue.values()) {
      sumVal += valByDay.get(date) ?? 0;
    }
    result.set(date, {
      date,
      totalSavingsValueNok: roundTo(sumVal, 2),
      externalCashFlowNok: roundTo(externalFlowOnTradingDate.get(date) ?? 0, 2),
    });
  }

  return result;
}
