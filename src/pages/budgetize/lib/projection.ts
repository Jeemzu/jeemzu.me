import type { BudgetData, DebtPaymentStrategy, OneOffAccount, PersonTransfer } from '../types';
import { addDays, daysBetween, DEFAULT_PAYDAY_WEEKDAY, toISODate } from './paydays';
import { createAllocator } from './allocation';
import { entriesOn, type LedgerEntry } from './ledger';
import { personalExpenseOccursOn, personalExpenseShares } from './personalPlanning';
import { incomeKnownOn, paycheckOn, weekStartWeekday } from './paySchedule';
import { activeTransfers, computeFixedPlan } from './plan';

export { toISODate } from './paydays';

export type ProjectionOutflow = LedgerEntry;

export interface AccountWeek {
  depositCents: number;
  outflowCents: number;
  endBalanceCents: number;
}

export interface PersonContribution {
  autopayCents: number;
  essentialsCents: number;
}

export interface ProjectionDay {
  dateISO: string;
  /** True when anyone is paid this day. */
  isPayday: boolean;
  /** Parallel to Projection.people. */
  paid: boolean[];
  /** False when someone has no pay period covering this day. */
  incomeKnown: boolean;
  /** Parallel to Projection.people. */
  personal: AccountWeek[];
  /** Paycheck contributions only, parallel to Projection.people. */
  contributions: PersonContribution[];
  essentials: AccountWeek;
  autopay: AccountWeek;
  outflows: ProjectionOutflow[];
  inflows: ProjectionOutflow[];
}

export interface ProjectionWeek {
  startISO: string;
  /** Inclusive last day of the week. */
  endISO: string;
  paydayCount: number;
  /** False when any day had unknown income, so deposits are missing rather than zero. */
  incomeKnown: boolean;
  /** Parallel to Projection.people. */
  personal: AccountWeek[];
  /** Paycheck contributions only, parallel to Projection.people. */
  contributions: PersonContribution[];
  essentials: AccountWeek;
  autopay: AccountWeek;
  outflows: ProjectionOutflow[];
  /** One-off deposits landing this week, on top of the regular paychecks. */
  inflows: ProjectionOutflow[];
  days: ProjectionDay[];
}

export interface Projection {
  people: { id: string; name: string }[];
  weeks: ProjectionWeek[];
}

function dateOnly(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function emptyAccount(): AccountWeek {
  return { depositCents: 0, outflowCents: 0, endBalanceCents: 0 };
}

function daysUntilWeekday(d: Date, weekday: number): number {
  return ((weekday - d.getDay() + 7) % 7) || 7;
}

export type ProjectionRange = '8w' | '3m' | '4m' | '5m' | '6m' | '12m';

export const PROJECTION_RANGES: { value: ProjectionRange; label: string }[] = [
  { value: '8w', label: '8 weeks' },
  { value: '3m', label: '3 months' },
  { value: '4m', label: '4 months' },
  { value: '5m', label: '5 months' },
  { value: '6m', label: '6 months' },
  { value: '12m', label: '12 months' },
];

export const DEFAULT_PROJECTION_RANGE: ProjectionRange = '8w';

const MIN_WEEKS = 8;
const RANGE_MONTHS: Record<ProjectionRange, number> = { '8w': 0, '3m': 3, '4m': 4, '5m': 5, '6m': 6, '12m': 12 };

/** Fewest projection weeks whose last week reaches `start` plus the range's months (never under 8). */
export function weeksForRange(range: ProjectionRange, start: Date, weekStart = DEFAULT_PAYDAY_WEEKDAY): number {
  const months = RANGE_MONTHS[range];
  if (months === 0) return MIN_WEEKS;
  const startDate = dateOnly(start);
  const targetMonthEnd = new Date(startDate.getFullYear(), startDate.getMonth() + months + 1, 0);
  const target = new Date(
    targetMonthEnd.getFullYear(),
    targetMonthEnd.getMonth(),
    Math.min(startDate.getDate(), targetMonthEnd.getDate()),
  );
  const firstWeekEnd = addDays(startDate, daysUntilWeekday(startDate, weekStart) - 1);
  const daysLeft = daysBetween(firstWeekEnd, target);
  const weeks = daysLeft <= 0 ? 1 : 1 + Math.ceil(daysLeft / 7);
  return Math.max(MIN_WEEKS, weeks);
}

/** Forecast transfers: explicit ones, else confirmed, else recommended from `start`. */
export function forecastTransfers(
  data: BudgetData,
  start: Date,
  strategy: DebtPaymentStrategy,
): PersonTransfer[] {
  return activeTransfers(data, computeFixedPlan(data, start, strategy));
}

/**
 * Daily balances for every account from `start`. Each person's paycheck lands
 * on their own paydays and is split into the fixed transfers plus the personal
 * remainder. Balances are end of day; status checks subtract a payday's
 * deposits to see the low point before the paycheck lands.
 */
export function computeDailyForecast(
  data: BudgetData,
  start: Date,
  dayCount: number,
  strategy: DebtPaymentStrategy = data.debtStrategy,
  transfers: PersonTransfer[] = forecastTransfers(data, start, strategy),
): ProjectionDay[] {
  const startDate = dateOnly(start);
  const balances = data.people.map((p) => p.personalBalanceCents);
  let essentialsBalance = data.essentialsBalanceCents;
  let autopayBalance = data.autopayBalanceCents;
  const allocationFor = createAllocator(data, strategy, transfers);
  const personIndex = new Map(data.people.map((p, i) => [p.id, i]));
  const days: ProjectionDay[] = [];

  for (let n = 0; n < dayCount; n++) {
    const d = addDays(startDate, n);
    const personal = data.people.map(emptyAccount);
    const contributions = data.people.map(() => ({ autopayCents: 0, essentialsCents: 0 }));
    const essentials = emptyAccount();
    const autopay = emptyAccount();
    const outflows: ProjectionOutflow[] = [];
    const inflows: ProjectionOutflow[] = [];
    let incomeKnown = true;

    const account = (source: OneOffAccount, personId: string | null): AccountWeek | null => {
      if (source === 'autopay') return autopay;
      if (source === 'shared') return essentials;
      const i = personId === null ? -1 : personIndex.get(personId) ?? -1;
      return i >= 0 ? personal[i] : null;
    };

    const paid = data.people.map((person, i) => {
      if (!incomeKnownOn(person, d)) incomeKnown = false;
      const gross = paycheckOn(person, d);
      if (gross === null || gross <= 0) return false;
      const transfer = transfers[i];
      const toAutopay = transfer?.autopayPerPaycheckCents ?? 0;
      const toEssentials = transfer?.essentialsPerPaycheckCents ?? 0;
      personal[i].depositCents += gross - toAutopay - toEssentials;
      autopay.depositCents += toAutopay;
      essentials.depositCents += toEssentials;
      contributions[i] = { autopayCents: toAutopay, essentialsCents: toEssentials };
      return true;
    });

    const day = entriesOn(data, d, strategy);
    for (const expense of data.personalExpenses ?? []) {
      if (!personalExpenseOccursOn(expense, d)) continue;
      const shares = personalExpenseShares(expense, allocationFor({ year: d.getFullYear(), month: d.getMonth() }));
      if (!shares.incomeKnown && expense.personId === null) incomeKnown = false;
      shares.cents.forEach((amountCents, i) => {
        if (amountCents === 0) return;
        day.outflows.push({
          kind: 'personal-expense', targetId: expense.id, name: expense.name, amountCents,
          dateISO: toISODate(d), source: 'personal', personId: data.people[i].id,
          personalExpenseScope: expense.personId === null ? 'combined' : 'individual',
        });
      });
    }
    for (const entry of day.outflows) {
      const target = account(entry.source, entry.personId);
      if (!target) continue;
      target.outflowCents += entry.amountCents;
      outflows.push(entry);
    }
    for (const entry of day.inflows) {
      const target = account(entry.source, entry.personId);
      if (!target) continue;
      target.depositCents += entry.amountCents;
      inflows.push(entry);
    }

    data.people.forEach((_, i) => {
      balances[i] += personal[i].depositCents - personal[i].outflowCents;
      personal[i].endBalanceCents = balances[i];
    });
    essentialsBalance += essentials.depositCents - essentials.outflowCents;
    essentials.endBalanceCents = essentialsBalance;
    autopayBalance += autopay.depositCents - autopay.outflowCents;
    autopay.endBalanceCents = autopayBalance;

    days.push({
      dateISO: toISODate(d),
      isPayday: paid.some(Boolean),
      paid,
      incomeKnown,
      personal,
      contributions,
      essentials,
      autopay,
      outflows,
      inflows,
    });
  }
  return days;
}

/**
 * Weekly view of the daily forecast. Week 1 runs from `start` to the day before
 * the next week-start weekday (the first weekly payday's weekday, else
 * Wednesday), so money already in current balances is never double-counted.
 */
export function computeProjection(
  data: BudgetData,
  start: Date,
  weekCount = 8,
  strategy: DebtPaymentStrategy = data.debtStrategy,
  transfers?: PersonTransfer[],
): Projection {
  const startDate = dateOnly(start);
  const weekday = weekStartWeekday(data.people);
  const firstWeekDays = daysUntilWeekday(startDate, weekday);
  const totalDays = firstWeekDays + Math.max(0, weekCount - 1) * 7;
  const allDays = computeDailyForecast(data, startDate, totalDays, strategy, transfers);

  const weeks: ProjectionWeek[] = [];
  let offset = 0;
  for (let w = 0; w < weekCount; w++) {
    const length = w === 0 ? firstWeekDays : 7;
    const days = allDays.slice(offset, offset + length);
    offset += length;
    if (days.length === 0) break;
    const sumAccounts = (pick: (day: ProjectionDay) => AccountWeek): AccountWeek => ({
      depositCents: days.reduce((sum, day) => sum + pick(day).depositCents, 0),
      outflowCents: days.reduce((sum, day) => sum + pick(day).outflowCents, 0),
      endBalanceCents: pick(days[days.length - 1]).endBalanceCents,
    });
    weeks.push({
      startISO: days[0].dateISO,
      endISO: days[days.length - 1].dateISO,
      paydayCount: days.filter((day) => day.isPayday).length,
      incomeKnown: days.every((day) => day.incomeKnown),
      personal: data.people.map((_, i) => sumAccounts((day) => day.personal[i])),
      contributions: data.people.map((_, i) => ({
        autopayCents: days.reduce((sum, day) => sum + day.contributions[i].autopayCents, 0),
        essentialsCents: days.reduce((sum, day) => sum + day.contributions[i].essentialsCents, 0),
      })),
      essentials: sumAccounts((day) => day.essentials),
      autopay: sumAccounts((day) => day.autopay),
      outflows: days.flatMap((day) => day.outflows),
      inflows: days.flatMap((day) => day.inflows),
      days,
    });
  }

  return { people: data.people.map((p) => ({ id: p.id, name: p.name })), weeks };
}