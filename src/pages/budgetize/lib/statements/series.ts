import { daysBetween } from '../paydays';
import { parseISODate } from '../recurrence';
import type { SeriesSummary } from '../../../../utils/budgetAgentApi';
import { merchantDisplay, merchantKey } from './merchant';
import type { StatementTransaction } from './parse';
import { redactStatementText } from './redact';

export type SeriesCadence = SeriesSummary['cadence'];
export type DetectedStatus = SeriesSummary['status'];

export interface AmountChange {
  fromISO: string;
  cents: number;
}

/** A recurring merchant found in code. Amounts are positive cents; `direction` carries the sign. */
export interface DetectedSeries {
  id: string;
  key: string;
  merchant: string;
  direction: 'debit' | 'credit';
  cadence: SeriesCadence;
  /** Median gap in days between charges. */
  cycleDays: number;
  typicalCents: number;
  firstISO: string;
  lastISO: string;
  count: number;
  status: DetectedStatus;
  amountChanges: AmountChange[];
  /** Days of month seen, for monthly and semimonthly series. */
  daysOfMonth: number[];
  transactions: StatementTransaction[];
}

const CYCLE: Record<SeriesCadence, number> = {
  weekly: 7,
  biweekly: 14,
  semimonthly: 15,
  monthly: 30,
  quarterly: 91,
  annual: 365,
  irregular: 30,
};

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

function gap(fromISO: string, toISO: string): number {
  return daysBetween(parseISODate(fromISO)!, parseISODate(toISO)!);
}

/** Day-of-month clusters (±3 days); days 28+ count as month end (31). */
export function dayClusters(dates: string[]): number[] {
  const days = [...new Set(dates.map((iso) => (Number(iso.slice(8)) >= 28 ? 31 : Number(iso.slice(8)))))].sort(
    (a, b) => a - b,
  );
  const clusters: number[][] = [];
  for (const day of days) {
    const last = clusters.at(-1);
    if (last && day - last[0] <= 3) last.push(day);
    else clusters.push([day]);
  }
  return clusters.map((cluster) => median(cluster));
}

function cadenceFor(intervals: number[], dates: string[]): SeriesCadence {
  if (!intervals.length) return 'irregular';
  const typical = median(intervals);
  if (typical >= 5 && typical <= 9) return 'weekly';
  if (typical >= 12 && typical <= 18) return dayClusters(dates).length <= 2 ? 'semimonthly' : 'biweekly';
  if (typical >= 26 && typical <= 35) return 'monthly';
  if (typical >= 85 && typical <= 100) return 'quarterly';
  if (typical >= 350 && typical <= 380) return 'annual';
  return 'irregular';
}

function closeEnough(a: number, b: number): boolean {
  return Math.abs(a - b) <= Math.max(100, Math.round(Math.max(a, b) * 0.02));
}

/** Splits a series into runs of similar amounts; each new run is a price change. */
function amountSegments(transactions: StatementTransaction[]): { changes: AmountChange[]; typical: number } {
  const segments: { fromISO: string; amounts: number[] }[] = [];
  for (const tx of transactions) {
    const cents = Math.abs(tx.amountCents);
    const current = segments.at(-1);
    if (current && closeEnough(median(current.amounts), cents)) current.amounts.push(cents);
    else segments.push({ fromISO: tx.dateISO, amounts: [cents] });
  }
  // One stray amount between matching runs is noise, not two price changes.
  const merged = segments.filter(
    (segment, i) =>
      !(segment.amounts.length === 1 && i > 0 && i < segments.length - 1 &&
        closeEnough(median(segments[i - 1].amounts), median(segments[i + 1].amounts))),
  );
  const runs: typeof segments = [];
  for (const segment of merged) {
    const last = runs.at(-1);
    if (last && closeEnough(median(last.amounts), median(segment.amounts))) last.amounts.push(...segment.amounts);
    else runs.push({ ...segment, amounts: [...segment.amounts] });
  }
  return {
    changes: runs.slice(1).map((run) => ({ fromISO: run.fromISO, cents: median(run.amounts) })),
    typical: median(runs.at(-1)!.amounts),
  };
}

function statusFor(cadence: SeriesCadence, count: number, lastISO: string, asOfISO: string, cycle: number): DetectedStatus {
  if (count < 3 || cadence === 'irregular') return 'uncertain';
  return gap(lastISO, asOfISO) <= cycle + Math.max(5, Math.round(cycle / 2)) ? 'active' : 'ended';
}

/**
 * Groups transactions by merchant and direction and keeps the recurring ones.
 * `asOfISO` is the last statement date, not today, so a series that simply
 * has no newer statement yet is not reported as ended.
 */
export function detectSeries(transactions: StatementTransaction[], asOfISO?: string): DetectedSeries[] {
  if (!transactions.length) return [];
  const asOf = asOfISO ?? transactions.reduce((max, tx) => (tx.dateISO > max ? tx.dateISO : max), transactions[0].dateISO);
  const groups = new Map<string, StatementTransaction[]>();
  for (const tx of transactions) {
    const key = `${tx.amountCents < 0 ? 'debit' : 'credit'}|${merchantKey(tx.description)}`;
    groups.set(key, [...(groups.get(key) ?? []), tx]);
  }
  const result: DetectedSeries[] = [];
  for (const [groupKey, rows] of groups) {
    const sorted = [...rows].sort((a, b) => a.dateISO.localeCompare(b.dateISO));
    const dates = sorted.map((tx) => tx.dateISO);
    const intervals = dates.slice(1).map((date, i) => gap(dates[i], date)).filter((days) => days > 0);
    const cadence = cadenceFor(intervals, dates);
    if (sorted.length < 2 || (cadence === 'irregular' && sorted.length < 3)) continue;
    const [direction, key] = groupKey.split('|') as ['debit' | 'credit', string];
    const cycleDays = intervals.length ? median(intervals) : CYCLE[cadence];
    const amounts = cadence === 'irregular'
      ? { changes: [], typical: median(sorted.map((tx) => Math.abs(tx.amountCents))) }
      : amountSegments(sorted);
    result.push({
      id: `s${result.length + 1}`,
      key,
      merchant: merchantDisplay(key),
      direction,
      cadence,
      cycleDays,
      typicalCents: amounts.typical,
      firstISO: dates[0],
      lastISO: dates.at(-1)!,
      count: sorted.length,
      status: statusFor(cadence, sorted.length, dates.at(-1)!, asOf, cadence === 'irregular' ? cycleDays : CYCLE[cadence]),
      amountChanges: amounts.changes,
      daysOfMonth: dayClusters(dates),
      transactions: sorted,
    });
  }
  return result.sort((a, b) => b.typicalCents - a.typicalCents || a.key.localeCompare(b.key));
}

/** The only statement-derived content sent to the assistant: redacted merchant text and code-computed facts. */
export function toSummary(series: DetectedSeries): SeriesSummary {
  return {
    id: series.id,
    merchant: redactStatementText(series.merchant).slice(0, 200) || 'Unknown',
    direction: series.direction,
    cadence: series.cadence,
    typicalCents: series.typicalCents,
    firstISO: series.firstISO,
    lastISO: series.lastISO,
    count: series.count,
    status: series.status,
    amountChanges: series.amountChanges,
  };
}
