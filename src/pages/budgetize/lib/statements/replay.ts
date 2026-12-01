import { addDays, toISODate } from '../paydays';
import { billAmountOn, parseISODate } from '../recurrence';
import { paycheckOn } from '../paySchedule';
import type { BudgetData } from '../../types';
import type { StatementTransaction } from './parse';
import type { DetectedSeries } from './series';
import { effectiveStatus, type ReviewChoices, type ReviewItem } from './setup';

/** Ties a budget entry to the statement series it should reproduce. */
export type ReplayLink =
  | { kind: 'bill'; billId: string; seriesIds: string[] }
  | { kind: 'income'; personId: string; seriesIds: string[] };

export interface ReplayRow {
  key: string;
  name: string;
  expectedCents: number;
  actualCents: number;
  diffCents: number;
  ok: boolean;
}

export interface ReplayResult {
  fromISO: string;
  toISO: string;
  rows: ReplayRow[];
  driftCents: number;
  passed: boolean;
}

const WINDOW_DAYS = 61;
const MATCH_DAYS = 4;

export function rowTolerance(expectedCents: number, actualCents: number): number {
  return Math.max(500, Math.round(Math.max(expectedCents, actualCents) * 0.05));
}

/**
 * Links confirmed review items to entries in the proposed budget. New bills
 * are found by name among bills that were not in the budget before.
 */
export function linkSetup(items: ReviewItem[], choices: ReviewChoices, before: BudgetData, after: BudgetData): ReplayLink[] {
  const existingIds = new Set(before.bills.map((bill) => bill.id));
  const bills = new Map<string, string[]>();
  const people = new Map<string, string[]>();
  for (const item of items) {
    if (!effectiveStatus(item, choices) || !item.label) continue;
    const { label, series } = item;
    if (item.kind === 'income') {
      if (label.personId && after.people.some((person) => person.id === label.personId)) {
        people.set(label.personId, [...(people.get(label.personId) ?? []), series.id]);
      }
      continue;
    }
    const billId =
      (label.matchBillId && after.bills.some((bill) => bill.id === label.matchBillId) ? label.matchBillId : null) ??
      after.bills.find((bill) => !existingIds.has(bill.id) && bill.name === label.label)?.id;
    if (billId) bills.set(billId, [...(bills.get(billId) ?? []), series.id]);
  }
  return [
    ...[...bills].map(([billId, seriesIds]): ReplayLink => ({ kind: 'bill', billId, seriesIds })),
    ...[...people].map(([personId, seriesIds]): ReplayLink => ({ kind: 'income', personId, seriesIds })),
  ];
}

/**
 * Pairs each expected charge with the nearest unused actual one within a few
 * days. Unpaired charges near the window edges are ignored: they likely fall
 * just outside the statements.
 */
function compare(expected: { iso: string; cents: number }[], actual: StatementTransaction[], fromISO: string, toISO: string) {
  const near = (iso: string, edge: string) => Math.abs(gapDays(iso, edge)) < MATCH_DAYS;
  const unused = [...actual];
  let expectedCents = 0;
  let actualCents = 0;
  for (const entry of expected) {
    let best = -1;
    for (let i = 0; i < unused.length; i++) {
      const distance = Math.abs(gapDays(entry.iso, unused[i].dateISO));
      if (distance <= MATCH_DAYS && (best < 0 || distance < Math.abs(gapDays(entry.iso, unused[best].dateISO)))) best = i;
    }
    if (best >= 0) {
      expectedCents += entry.cents;
      actualCents += Math.abs(unused[best].amountCents);
      unused.splice(best, 1);
    } else if (!near(entry.iso, fromISO) && !near(entry.iso, toISO)) {
      expectedCents += entry.cents;
    }
  }
  for (const tx of unused) {
    if (!near(tx.dateISO, fromISO) && !near(tx.dateISO, toISO)) actualCents += Math.abs(tx.amountCents);
  }
  return { expectedCents, actualCents };
}

function gapDays(a: string, b: string): number {
  return Math.round((parseISODate(b)!.getTime() - parseISODate(a)!.getTime()) / 86_400_000);
}

/** Replays the last ~2 months of statements against the proposed budget. */
export function replaySetup(
  budget: BudgetData,
  links: ReplayLink[],
  series: DetectedSeries[],
  asOfISO: string,
): ReplayResult {
  const firstISO = series.reduce((min, entry) => (entry.firstISO < min ? entry.firstISO : min), asOfISO);
  const windowStart = toISODate(addDays(parseISODate(asOfISO)!, -WINDOW_DAYS));
  const fromISO = firstISO > windowStart ? firstISO : windowStart;
  const days: Date[] = [];
  for (let day = parseISODate(fromISO)!; toISODate(day) <= asOfISO; day = addDays(day, 1)) days.push(day);
  const byId = new Map(series.map((entry) => [entry.id, entry]));
  const inWindow = (ids: string[]) =>
    ids.flatMap((id) => byId.get(id)?.transactions ?? []).filter((tx) => tx.dateISO >= fromISO && tx.dateISO <= asOfISO);

  const rows: ReplayRow[] = [];
  for (const link of links) {
    let name: string;
    const expected: { iso: string; cents: number }[] = [];
    if (link.kind === 'bill') {
      const bill = budget.bills.find((entry) => entry.id === link.billId);
      if (!bill) continue;
      name = bill.name;
      for (const day of days) {
        const cents = billAmountOn(bill, day, budget.overrides);
        if (cents !== null) expected.push({ iso: toISODate(day), cents });
      }
    } else {
      const person = budget.people.find((entry) => entry.id === link.personId);
      if (!person) continue;
      name = `${person.name} pay`;
      for (const day of days) {
        const cents = paycheckOn(person, day);
        if (cents !== null) expected.push({ iso: toISODate(day), cents });
      }
    }
    const { expectedCents, actualCents } = compare(expected, inWindow(link.seriesIds), fromISO, asOfISO);
    const diffCents = expectedCents - actualCents;
    rows.push({
      key: `${link.kind}:${link.kind === 'bill' ? link.billId : link.personId}`,
      name,
      expectedCents,
      actualCents,
      diffCents,
      ok: Math.abs(diffCents) <= rowTolerance(expectedCents, actualCents),
    });
  }
  return {
    fromISO,
    toISO: asOfISO,
    rows,
    driftCents: rows.reduce((sum, row) => sum + Math.abs(row.diffCents), 0),
    passed: rows.every((row) => row.ok),
  };
}
