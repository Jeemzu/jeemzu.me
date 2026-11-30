import type { MonthRef } from '../types';

/** JS weekday index for Wednesday: legacy budgets' payday and the default week start. */
export const DEFAULT_PAYDAY_WEEKDAY = 3;

export function toISODate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function addDays(d: Date, days: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days);
}

/** Whole days from `from` to `to`, immune to DST shifts. */
export function daysBetween(from: Date, to: Date): number {
  const a = Date.UTC(from.getFullYear(), from.getMonth(), from.getDate());
  const b = Date.UTC(to.getFullYear(), to.getMonth(), to.getDate());
  return Math.round((b - a) / 86_400_000);
}

export function daysInMonth(year: number, month: number): number {
  return new Date(year, month + 1, 0).getDate();
}

/** Clamp due days 29-31 to the last day of shorter months. */
export function resolveDueDay(year: number, month: number, dueDay: number): number {
  return Math.min(dueDay, daysInMonth(year, month));
}

/** Day numbers (1-based) of every given weekday in the month (Wednesday by default). */
export function getPaydays(year: number, month: number, weekday = DEFAULT_PAYDAY_WEEKDAY): number[] {
  const firstWeekday = new Date(year, month, 1).getDay();
  const offset = (weekday - firstWeekday + 7) % 7;
  const total = daysInMonth(year, month);
  const days: number[] = [];
  for (let day = 1 + offset; day <= total; day += 7) days.push(day);
  return days;
}

export function addMonths(ref: MonthRef, delta: number): MonthRef {
  const d = new Date(ref.year, ref.month + delta, 1);
  return { year: d.getFullYear(), month: d.getMonth() };
}

/** Month containing a yyyy-mm-dd date; null when malformed. */
export function parseMonthRef(iso: string): MonthRef | null {
  const match = /^(\d{4})-(\d{2})-\d{2}$/.exec(iso);
  if (!match) return null;
  const month = Number(match[2]) - 1;
  return month >= 0 && month <= 11 ? { year: Number(match[1]), month } : null;
}

const monthFmt = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric' });

export function monthLabel(ref: MonthRef): string {
  return monthFmt.format(new Date(ref.year, ref.month, 1));
}

const dayFmt = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });

export function formatMonthDay(ref: MonthRef, day: number): string {
  return dayFmt.format(new Date(ref.year, ref.month, day));
}
