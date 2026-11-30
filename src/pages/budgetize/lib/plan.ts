import type {
  AccountSource,
  BudgetData,
  DebtPaymentStrategy,
  PersonTransfer,
  PlanSmoothing,
} from '../types';
import { paycheckLock, splitProportionally } from './contributions';
import { entriesOn } from './ledger';
import { addDays, daysBetween, toISODate } from './paydays';
import { paycheckOn } from './paySchedule';

export const PLAN_HORIZON_MONTHS = 12;
/** Transfers are whole dollars so they can be typed into a bank or payroll form as-is. */
const TRANSFER_STEP_CENTS = 100;

export interface AccountPlan {
  account: AccountSource;
  cushionCents: number;
  /** Parallel to `data.people`; 0 for people without paydays in the horizon. */
  perPaycheckCents: number[];
  /** One-time deposit needed beyond the current balance; 0 when none. */
  topUpCents: number;
  /** First date the balance would dip below the cushion without the top-up. */
  topUpByISO: string | null;
  /** Lowest balance (charges cleared, before that day's deposits) with the top-up made. */
  lowCents: number;
  lowISO: string;
  /** Charges minus one-off deposits across the horizon. */
  horizonChargesCents: number;
  /** True when nobody unlocked has pay in the horizon, so amounts can't adjust. */
  fixedByLocks: boolean;
}

export interface PersonalGap {
  personId: string;
  /** Most the transfers exceed a paycheck by. */
  shortCents: number;
  dateISO: string;
}

export interface PlanVariant {
  smoothing: PlanSmoothing;
  essentials: AccountPlan;
  autopay: AccountPlan;
  transfers: PersonTransfer[];
  personalGaps: PersonalGap[];
}

export interface FixedPlan {
  startISO: string;
  /** Inclusive last day of the horizon. */
  endISO: string;
  variants: Record<PlanSmoothing, PlanVariant>;
}

/** Inputs shared by both accounts across the horizon. */
interface Horizon {
  start: Date;
  days: number;
  /** [day][person] gross pay landing, 0 when none. */
  pay: number[][];
  /** Paydays per person in the horizon. */
  paydayCount: number[];
  grossTotal: number[];
}

export function horizonEnd(start: Date): Date {
  return addDays(new Date(start.getFullYear(), start.getMonth() + PLAN_HORIZON_MONTHS, start.getDate()), -1);
}

function buildHorizon(data: BudgetData, start: Date): Horizon {
  const days = daysBetween(start, horizonEnd(start)) + 1;
  const pay: number[][] = [];
  const paydayCount = data.people.map(() => 0);
  const grossTotal = data.people.map(() => 0);
  for (let t = 0; t < days; t++) {
    const date = addDays(start, t);
    pay.push(data.people.map((person, p) => {
      const cents = paycheckOn(person, date) ?? 0;
      if (cents > 0) {
        paydayCount[p]++;
        grossTotal[p] += cents;
      }
      return cents;
    }));
  }
  return { start, days, pay, paydayCount, grossTotal };
}

/** Charges minus one-off deposits per day for one account. */
export function accountNet(
  data: BudgetData,
  account: AccountSource,
  start: Date,
  days: number,
  strategy: DebtPaymentStrategy,
): number[] {
  const net: number[] = [];
  for (let t = 0; t < days; t++) {
    const { outflows, inflows } = entriesOn(data, addDays(start, t), strategy);
    let cents = 0;
    for (const entry of outflows) if (entry.source === account) cents += entry.amountCents;
    for (const entry of inflows) if (entry.source === account) cents -= entry.amountCents;
    net.push(cents);
  }
  return net;
}

interface Simulation {
  /** Largest gap below the cushion; 0 when never below. */
  deficitCents: number;
  firstBelow: number;
  lowCents: number;
  low: number;
}

/** Charges on a payday clear before that day's deposit. */
function simulate(
  horizon: Horizon,
  net: number[],
  amounts: number[],
  openingCents: number,
  cushionCents: number,
  upTo = horizon.days - 1,
): Simulation {
  let balance = openingCents;
  let deficitCents = 0;
  let firstBelow = -1;
  let lowCents = Number.POSITIVE_INFINITY;
  let low = 0;
  for (let t = 0; t <= upTo; t++) {
    balance -= net[t];
    if (balance < lowCents) {
      lowCents = balance;
      low = t;
    }
    if (balance < cushionCents) {
      deficitCents = Math.max(deficitCents, cushionCents - balance);
      if (firstBelow === -1) firstBelow = t;
    }
    const row = horizon.pay[t];
    for (let p = 0; p < row.length; p++) if (row[p] > 0) balance += amounts[p];
  }
  return { deficitCents, firstBelow, lowCents: Number.isFinite(lowCents) ? lowCents : balance, low };
}

function roundUp(cents: number): number {
  return Math.ceil(cents / TRANSFER_STEP_CENTS) * TRANSFER_STEP_CENTS;
}

function planAccount(
  data: BudgetData,
  horizon: Horizon,
  account: AccountSource,
  strategy: DebtPaymentStrategy,
): Record<PlanSmoothing, AccountPlan> {
  const settings = data.planSettings;
  const cushionCents = account === 'shared' ? settings.essentialsCushionCents : settings.autopayCushionCents;
  const opening = account === 'shared' ? data.essentialsBalanceCents : data.autopayBalanceCents;
  const net = accountNet(data, account, horizon.start, horizon.days, strategy);
  const horizonChargesCents = net.reduce((a, b) => a + b, 0);
  const locks = data.people.map((person) => paycheckLock(person, account));
  const unlocked = data.people.map((_, p) => locks[p] === null && horizon.paydayCount[p] > 0);
  const lockedTotal = locks.reduce<number>((sum, lock, p) => sum + (lock ?? 0) * horizon.paydayCount[p], 0);

  const amountsFor = (totalCents: number): number[] => {
    const indices = unlocked.flatMap((ok, p) => ok ? [p] : []);
    const shares = splitProportionally(Math.max(0, totalCents), indices.map((p) => horizon.grossTotal[p]));
    const amounts = data.people.map((_, p) => locks[p] ?? 0);
    indices.forEach((p, n) => { amounts[p] = roundUp(shares[n] / horizon.paydayCount[p]); });
    return amounts;
  };

  const build = (amounts: number[], topUp: number, base: Simulation): AccountPlan => {
    const funded = simulate(horizon, net, amounts, opening + topUp, cushionCents);
    return {
      account,
      cushionCents,
      perPaycheckCents: amounts,
      topUpCents: topUp,
      topUpByISO: topUp > 0 && base.firstBelow >= 0 ? toISODate(addDays(horizon.start, base.firstBelow)) : null,
      lowCents: funded.lowCents,
      lowISO: toISODate(addDays(horizon.start, funded.low)),
      horizonChargesCents,
      fixedByLocks: !unlocked.some(Boolean),
    };
  };

  const steady = Math.max(0, horizonChargesCents - lockedTotal);
  const steadyAmounts = amountsFor(steady);
  const steadyRun = simulate(horizon, net, steadyAmounts, opening, cushionCents);
  const topUpPlan = build(steadyAmounts, steadyRun.deficitCents, steadyRun);

  const firstUnlocked = horizon.pay.findIndex((row) => row.some((cents, p) => cents > 0 && unlocked[p]));
  if (firstUnlocked === -1) return { 'top-up': topUpPlan, raise: topUpPlan };

  // Only what is due before the first adjustable deposit can't be fixed by a bigger transfer.
  const unavoidable = simulate(horizon, net, steadyAmounts, opening, cushionCents, firstUnlocked).deficitCents;
  const fits = (total: number) =>
    simulate(horizon, net, amountsFor(total), opening + unavoidable, cushionCents).deficitCents === 0;
  let lo = steady;
  let hi = Math.max(steady, TRANSFER_STEP_CENTS);
  for (let i = 0; !fits(hi) && i < 40; i++) {
    lo = hi;
    hi *= 2;
  }
  if (fits(lo)) hi = lo;
  while (hi - lo > TRANSFER_STEP_CENTS) {
    const mid = Math.floor((lo + hi) / 2);
    if (fits(mid)) hi = mid;
    else lo = mid;
  }
  const raisedAmounts = amountsFor(hi);
  const raiseBase = simulate(horizon, net, raisedAmounts, opening, cushionCents);
  return { 'top-up': topUpPlan, raise: build(raisedAmounts, unavoidable, raiseBase) };
}

function personalGaps(data: BudgetData, horizon: Horizon, transfers: PersonTransfer[]): PersonalGap[] {
  const gaps: PersonalGap[] = [];
  data.people.forEach((person, p) => {
    const carve = transfers[p].essentialsPerPaycheckCents + transfers[p].autopayPerPaycheckCents;
    let worst: PersonalGap | null = null;
    for (let t = 0; t < horizon.days; t++) {
      const gross = horizon.pay[t][p];
      const short = carve - gross;
      if (gross > 0 && short > 0 && (!worst || short > worst.shortCents)) {
        worst = { personId: person.id, shortCents: short, dateISO: toISODate(addDays(horizon.start, t)) };
      }
    }
    if (worst) gaps.push(worst);
  });
  return gaps;
}

/**
 * Fixed per-paycheck transfers into essentials and auto-pay sized over the next
 * 12 months, keeping each account above its cushion. Locked people keep their
 * lock; everyone else splits the rest by share of horizon gross pay. Pure and
 * deterministic for a given budget and start date.
 */
export function computeFixedPlan(
  data: BudgetData,
  start: Date,
  strategy: DebtPaymentStrategy = data.debtStrategy,
): FixedPlan {
  const startDate = new Date(start.getFullYear(), start.getMonth(), start.getDate());
  const horizon = buildHorizon(data, startDate);
  const essentials = planAccount(data, horizon, 'shared', strategy);
  const autopay = planAccount(data, horizon, 'autopay', strategy);
  const variant = (smoothing: PlanSmoothing): PlanVariant => {
    const transfers = data.people.map((person, p): PersonTransfer => ({
      personId: person.id,
      essentialsPerPaycheckCents: essentials[smoothing].perPaycheckCents[p],
      autopayPerPaycheckCents: autopay[smoothing].perPaycheckCents[p],
    }));
    return {
      smoothing,
      essentials: essentials[smoothing],
      autopay: autopay[smoothing],
      transfers,
      personalGaps: personalGaps(data, horizon, transfers),
    };
  };
  return {
    startISO: toISODate(startDate),
    endISO: toISODate(horizonEnd(startDate)),
    variants: { 'top-up': variant('top-up'), raise: variant('raise') },
  };
}

/** The variant the user's settings select. */
export function recommendedVariant(data: BudgetData, plan: FixedPlan): PlanVariant {
  return plan.variants[data.planSettings.smoothing];
}

/** Transfers the forecast runs on: what's set up at the bank, else the recommendation. */
export function activeTransfers(data: BudgetData, plan: FixedPlan): PersonTransfer[] {
  const recommended = recommendedVariant(data, plan).transfers;
  if (!data.confirmedPlan) return recommended;
  return data.people.map((person, p) =>
    data.confirmedPlan!.transfers.find((t) => t.personId === person.id) ?? recommended[p]);
}
