import type { MonthlyIncome, MonthRef, PayCadence, PayPeriod, PersonIncome } from '../types';
import { compareMonthlyIncome } from '../types';
import {
  addDays,
  daysBetween,
  daysInMonth,
  DEFAULT_PAYDAY_WEEKDAY,
  getPaydays,
  resolveDueDay,
  toISODate,
} from './paydays';
import { parseISODate } from './recurrence';

export const CADENCE_LABELS: Record<PayCadence, string> = {
  weekly: 'Weekly',
  biweekly: 'Every 2 weeks',
  semimonthly: 'Twice a month',
  monthly: 'Monthly',
};

const STRIDE: Partial<Record<PayCadence, number>> = { weekly: 7, biweekly: 14 };

export function defaultPayDays(cadence: PayCadence): number[] {
  if (cadence === 'semimonthly') return [15, 31];
  if (cadence === 'monthly') return [31];
  return [];
}

/** Saturday and Sunday paydays land on the Friday before. */
function businessDay(date: Date): Date {
  const weekday = date.getDay();
  if (weekday === 6) return addDays(date, -1);
  if (weekday === 0) return addDays(date, -2);
  return date;
}

/** Calendar-day paydays (after weekend shifts) for a semimonthly or monthly period in one month. */
function calendarPaydays(period: PayPeriod, year: number, month: number): Date[] {
  return period.payDays.map((day) => businessDay(new Date(year, month, resolveDueDay(year, month, day))));
}

/** True when the period's cadence pays on this date, ignoring its start and end. */
function cadencePaysOn(period: PayPeriod, date: Date): boolean {
  const stride = STRIDE[period.cadence];
  if (stride !== undefined) {
    const anchor = parseISODate(period.anchorISO);
    if (!anchor) return false;
    const elapsed = daysBetween(anchor, date);
    return elapsed % stride === 0;
  }
  const iso = toISODate(date);
  // A weekend shift can pull the first of next month's paydays back into this month.
  for (const offset of [0, 1]) {
    const ref = new Date(date.getFullYear(), date.getMonth() + offset, 1);
    if (calendarPaydays(period, ref.getFullYear(), ref.getMonth()).some((d) => toISODate(d) === iso)) {
      return true;
    }
  }
  return false;
}

function covers(period: PayPeriod, iso: string): boolean {
  return iso >= period.anchorISO && (period.endISO === null || iso <= period.endISO);
}

/** The period in force on a date: the latest-anchored one covering it. */
export function activePeriod(person: PersonIncome, date: Date): PayPeriod | null {
  const iso = toISODate(date);
  let match: PayPeriod | null = null;
  for (const period of person.payPeriods) {
    if (!covers(period, iso)) continue;
    if (!match || period.anchorISO >= match.anchorISO) match = period;
  }
  return match;
}

/** Gross pay landing on this date, or null when nothing is paid. */
export function paycheckOn(person: PersonIncome, date: Date): number | null {
  const period = activePeriod(person, date);
  return period && cadencePaysOn(period, date) ? period.perPaycheckCents : null;
}

export function incomeKnownOn(person: PersonIncome, date: Date): boolean {
  return activePeriod(person, date) !== null;
}

export interface MonthIncome {
  /** True when any day of the month is covered by a pay period. */
  known: boolean;
  /** Paydays (1-based) and their gross. */
  paydays: { day: number; cents: number }[];
  paycheckCount: number;
  grossCents: number;
  /** Average gross per paycheck, rounded. */
  perPaycheckCents: number;
}

export function monthIncome(person: PersonIncome, ref: MonthRef): MonthIncome {
  const paydays: { day: number; cents: number }[] = [];
  let known = false;
  for (let day = 1; day <= daysInMonth(ref.year, ref.month); day++) {
    const date = new Date(ref.year, ref.month, day);
    if (!known && incomeKnownOn(person, date)) known = true;
    const cents = paycheckOn(person, date);
    if (cents !== null) paydays.push({ day, cents });
  }
  const grossCents = paydays.reduce((sum, p) => sum + p.cents, 0);
  return {
    known,
    paydays,
    paycheckCount: paydays.length,
    grossCents,
    perPaycheckCents: paydays.length ? Math.round(grossCents / paydays.length) : 0,
  };
}

/** First date on or after `from` the period's cadence pays, or null within a year. */
export function nextCadencePayday(period: PayPeriod, from: Date): Date | null {
  const stride = STRIDE[period.cadence];
  if (stride !== undefined) {
    const anchor = parseISODate(period.anchorISO);
    if (!anchor) return null;
    const elapsed = daysBetween(anchor, from);
    const steps = Math.max(0, Math.ceil(elapsed / stride));
    return addDays(anchor, steps * stride);
  }
  for (let d = 0; d < 400; d++) {
    const date = addDays(from, d);
    if (cadencePaysOn(period, date)) return date;
  }
  return null;
}

/** Weekday weekly views start on: the first weekly or biweekly anchor, else Wednesday. */
export function weekStartWeekday(people: PersonIncome[]): number {
  for (const person of people) {
    for (const period of person.payPeriods) {
      if (!STRIDE[period.cadence]) continue;
      const anchor = parseISODate(period.anchorISO);
      if (anchor) return anchor.getDay();
    }
  }
  return DEFAULT_PAYDAY_WEEKDAY;
}

/** Latest date any period covers; null when someone has an open-ended period or there are none. */
export function lastKnownIncomeISO(people: PersonIncome[]): string | null {
  let last: string | null = null;
  for (const person of people) {
    for (const period of person.payPeriods) {
      if (period.endISO === null) return null;
      if (!last || period.endISO > last) last = period.endISO;
    }
  }
  return last;
}

function monthEndISO(ref: MonthRef): string {
  return toISODate(new Date(ref.year, ref.month + 1, 0));
}

function newId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `period-${Math.random().toString(36).slice(2)}`;
}

/**
 * Pre-v10 monthly schedules become weekly Wednesday periods: one per run of
 * consecutive months with the same per-paycheck pay. Gaps stay unknown.
 */
export function periodsFromMonthlySchedule(schedule: MonthlyIncome[]): PayPeriod[] {
  const sorted = [...schedule].sort(compareMonthlyIncome);
  const periods: PayPeriod[] = [];
  let run: { first: MonthRef; last: MonthRef; cents: number } | null = null;
  const flush = () => {
    if (!run) return;
    const day = getPaydays(run.first.year, run.first.month)[0];
    periods.push({
      id: newId(),
      label: '',
      cadence: 'weekly',
      anchorISO: toISODate(new Date(run.first.year, run.first.month, day)),
      endISO: monthEndISO(run.last),
      payDays: [],
      perPaycheckCents: run.cents,
    });
  };
  for (const entry of sorted) {
    const ref = { year: entry.year, month: entry.month };
    const next = run && new Date(run.last.year, run.last.month + 1, 1);
    if (run && next && next.getFullYear() === ref.year && next.getMonth() === ref.month
      && run.cents === entry.perPaycheckCents) {
      run.last = ref;
      continue;
    }
    flush();
    run = { first: ref, last: ref, cents: entry.perPaycheckCents };
  }
  flush();
  return periods;
}

/**
 * Sets one month's pay, keeping the cadence in force at the month start (weekly
 * Wednesday when none). Overlapping periods are trimmed around the month and
 * any tail after it resumes on its own cadence.
 */
export function setMonthPay(
  periods: PayPeriod[],
  ref: MonthRef,
  perPaycheckCents: number,
): PayPeriod[] {
  const monthStart = new Date(ref.year, ref.month, 1);
  const startISO = toISODate(monthStart);
  const endISO = monthEndISO(ref);
  const after = addDays(new Date(ref.year, ref.month + 1, 0), 1);
  const template = activePeriod({ id: '', name: '', payPeriods: periods, personalBalanceCents: 0 }, monthStart)
    ?? [...periods].filter((p) => p.anchorISO < startISO).sort((a, b) => a.anchorISO.localeCompare(b.anchorISO)).pop()
    ?? null;

  const result: PayPeriod[] = [];
  for (const period of periods) {
    const overlaps = period.anchorISO <= endISO && (period.endISO === null || period.endISO >= startISO);
    if (!overlaps) {
      result.push(period);
      continue;
    }
    if (period.anchorISO < startISO) {
      result.push({ ...period, endISO: toISODate(addDays(monthStart, -1)) });
    }
    if (period.endISO === null || period.endISO > endISO) {
      const resume = nextCadencePayday(period, after);
      if (resume && (period.endISO === null || toISODate(resume) <= period.endISO)) {
        result.push({ ...period, id: newId(), anchorISO: toISODate(resume) });
      }
    }
  }

  const base: PayPeriod = template
    ? { ...template, id: newId() }
    : { id: newId(), label: '', cadence: 'weekly', anchorISO: '', endISO: null, payDays: [], perPaycheckCents: 0 };
  if (!template) {
    base.anchorISO = toISODate(new Date(ref.year, ref.month, getPaydays(ref.year, ref.month)[0]));
  }
  const first = template ? nextCadencePayday(base, monthStart) : parseISODate(base.anchorISO);
  if (first && toISODate(first) <= endISO) {
    result.push({ ...base, anchorISO: toISODate(first), endISO, perPaycheckCents });
  }
  return result.sort((a, b) => a.anchorISO.localeCompare(b.anchorISO));
}

/**
 * Lays incoming periods over existing ones: existing periods are trimmed out of
 * each incoming range, and any part after it resumes on its own cadence.
 */
export function mergePayPeriods(existing: PayPeriod[], incoming: PayPeriod[]): PayPeriod[] {
  let result = [...existing];
  for (const period of incoming) {
    const next: PayPeriod[] = [];
    for (const old of result) {
      const overlaps = old.anchorISO <= (period.endISO ?? '9999-12-31')
        && (old.endISO === null || old.endISO >= period.anchorISO);
      if (!overlaps) {
        next.push(old);
        continue;
      }
      const startDate = parseISODate(period.anchorISO)!;
      if (old.anchorISO < period.anchorISO) {
        next.push({ ...old, endISO: toISODate(addDays(startDate, -1)) });
      }
      if (period.endISO !== null && (old.endISO === null || old.endISO > period.endISO)) {
        const resume = nextCadencePayday(old, addDays(parseISODate(period.endISO)!, 1));
        if (resume && (old.endISO === null || toISODate(resume) <= old.endISO)) {
          next.push({ ...old, id: newId(), anchorISO: toISODate(resume) });
        }
      }
    }
    result = [...next, period];
  }
  return result.sort((a, b) => a.anchorISO.localeCompare(b.anchorISO));
}

/** Months (first to last) touched by any pay period, capped at `limit` open-ended months from `from`. */
export function payPeriodMonths(people: PersonIncome[], from: MonthRef, limit = 12): MonthRef[] {
  let first: string | null = null;
  let last: string | null = null;
  let open = false;
  for (const person of people) {
    for (const period of person.payPeriods) {
      if (!first || period.anchorISO < first) first = period.anchorISO;
      if (period.endISO === null) open = true;
      else if (!last || period.endISO > last) last = period.endISO;
    }
  }
  if (!first) return [];
  const startDate = parseISODate(first)!;
  const openEnd = new Date(from.year, from.month + limit, 0);
  const lastDate = open ? openEnd : (parseISODate(last) ?? openEnd);
  const months: MonthRef[] = [];
  for (let d = new Date(startDate.getFullYear(), startDate.getMonth(), 1); d <= lastDate;
    d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) {
    months.push({ year: d.getFullYear(), month: d.getMonth() });
  }
  return months;
}
