import type { BudgetOp, BudgetProposal, SeriesLabel } from '../../../../utils/budgetAgentApi';
import { addDays, toISODate } from '../paydays';
import { parseISODate } from '../recurrence';
import type { BudgetData, PayCadence, RecurrenceFrequency } from '../../types';
import type { DetectedSeries } from './series';

export type ReviewStatus = 'active' | 'ended' | 'replaced' | 'uncertain';
export type ReviewKind = SeriesLabel['kind'];

export interface ReviewItem {
  series: DetectedSeries;
  label: SeriesLabel | null;
  kind: ReviewKind;
  /** Computed in code; the assistant never decides it. */
  status: ReviewStatus;
  /** Series id of the active item that took over, when status is 'replaced'. */
  replacedBy: string | null;
}

/** The user's decisions per series id. Nothing is proposed until an item is confirmed. */
export interface ReviewChoice {
  confirmed: boolean;
  /** Keeps this bill active alongside another of the same category. */
  keepBoth: boolean;
}
export type ReviewChoices = Record<string, ReviewChoice>;

export interface ReviewConflict {
  kind: 'category' | 'income';
  seriesIds: string[];
  /** Existing budget items involved, by name. */
  existing: string[];
  message: string;
  /** Category overlaps can be confirmed with "keep both"; income ones must be resolved. */
  confirmable: boolean;
}

function isBillKind(kind: ReviewKind): boolean {
  return kind === 'bill' || kind === 'subscription';
}

function categoryOf(label: SeriesLabel | null): string | null {
  return label?.category?.trim() || null;
}

function groupOf(item: ReviewItem): string | null {
  const category = categoryOf(item.label);
  if (isBillKind(item.kind)) return category ? `bill:${category}` : null;
  if (item.kind === 'income') return item.label?.personId ? `income:${item.label.personId}` : null;
  return null;
}

/**
 * Combines detected series with assistant labels. An ended series is
 * 'replaced' when an active one of the same category (bills) or person
 * (income) starts around when it stopped.
 */
export function buildReviewItems(series: DetectedSeries[], labels: SeriesLabel[]): ReviewItem[] {
  const byId = new Map(labels.map((label) => [label.seriesId, label]));
  const items: ReviewItem[] = series.map((entry) => {
    const label = byId.get(entry.id) ?? null;
    return { series: entry, label, kind: label?.kind ?? 'ignore', status: entry.status, replacedBy: null };
  });
  for (const item of items) {
    if (item.status !== 'ended') continue;
    const group = groupOf(item);
    if (!group) continue;
    const earliest = toISODate(addDays(parseISODate(item.series.lastISO)!, -item.series.cycleDays));
    const successor = items
      .filter((other) => other !== item && other.status !== 'ended' && groupOf(other) === group && other.series.firstISO >= earliest)
      .sort((a, b) => a.series.firstISO.localeCompare(b.series.firstISO))[0];
    if (successor) {
      item.status = 'replaced';
      item.replacedBy = successor.series.id;
    }
  }
  return items;
}

/** Status used for planning: a confirmed uncertain item counts as active. */
export function effectiveStatus(item: ReviewItem, choices: ReviewChoices): ReviewStatus | null {
  const choice = choices[item.series.id];
  if (!choice?.confirmed || item.kind === 'ignore' || item.kind === 'transfer') return null;
  return item.status === 'uncertain' ? 'active' : item.status;
}

function activeOn(bill: { startISO: string | null; endISO: string | null }, iso: string): boolean {
  return (!bill.startISO || bill.startISO <= iso) && (!bill.endISO || bill.endISO >= iso);
}

function openPeriods(budget: BudgetData, personId: string, iso: string) {
  return budget.people.find((person) => person.id === personId)?.payPeriods.filter((period) => !period.endISO || period.endISO >= iso) ?? [];
}

function matchedPeriodId(item: ReviewItem, budget: BudgetData, asOfISO: string): string | null {
  const label = item.label;
  if (!label?.personId) return null;
  const periods = budget.people.find((person) => person.id === label.personId)?.payPeriods ?? [];
  if (label.matchPayPeriodId && periods.some((period) => period.id === label.matchPayPeriodId)) return label.matchPayPeriodId;
  const employer = label.employer?.trim().toLowerCase();
  if (!employer) return null;
  // The same employer already on file is the same paycheck, never a second one.
  return openPeriods(budget, label.personId, asOfISO).find((period) => period.label.trim().toLowerCase() === employer)?.id ?? null;
}

function matchedBillId(item: ReviewItem, budget: BudgetData): string | null {
  const id = item.label?.matchBillId;
  return id && budget.bills.some((bill) => bill.id === id) ? id : null;
}

/** Overlaps that must be resolved before a proposal is built. */
export function findConflicts(items: ReviewItem[], choices: ReviewChoices, budget: BudgetData, asOfISO: string): ReviewConflict[] {
  const active = items.filter((item) => effectiveStatus(item, choices) === 'active');
  const conflicts: ReviewConflict[] = [];
  const endedBills = new Set(
    items.filter((item) => ['ended', 'replaced'].includes(effectiveStatus(item, choices) ?? '')).map((item) => matchedBillId(item, budget)),
  );

  const categories = new Map<string, ReviewItem[]>();
  for (const item of active) {
    const category = categoryOf(item.label);
    if (isBillKind(item.kind) && category) categories.set(category, [...(categories.get(category) ?? []), item]);
  }
  for (const [category, group] of categories) {
    const matched = new Set(group.map((item) => matchedBillId(item, budget)));
    const existing = budget.bills.filter(
      (bill) => bill.category === category && activeOn(bill, asOfISO) && !matched.has(bill.id) && !endedBills.has(bill.id),
    );
    if (group.length + existing.length < 2) continue;
    const ids = group.map((item) => item.series.id);
    if (ids.every((id) => choices[id]?.keepBoth)) continue;
    conflicts.push({
      kind: 'category',
      seriesIds: ids,
      existing: existing.map((bill) => bill.name),
      message: `More than one active ${category} bill.`,
      confirmable: true,
    });
  }

  const people = new Map<string, ReviewItem[]>();
  for (const item of active) {
    if (item.kind === 'income' && item.label?.personId) {
      people.set(item.label.personId, [...(people.get(item.label.personId) ?? []), item]);
    }
  }
  for (const [personId, group] of people) {
    if (group.length < 2) continue;
    const name = budget.people.find((person) => person.id === personId)?.name ?? 'This person';
    conflicts.push({
      kind: 'income',
      seriesIds: group.map((item) => item.series.id),
      existing: [],
      message: `${name} has more than one active paycheck. Confirm only the current one.`,
      confirmable: false,
    });
  }
  return conflicts;
}

const BILL_FREQUENCY: Partial<Record<DetectedSeries['cadence'], RecurrenceFrequency>> = {
  weekly: 'weekly',
  biweekly: 'biweekly',
  monthly: 'monthly',
  quarterly: 'quarterly',
  annual: 'annual',
};
const PAY_CADENCE: Partial<Record<DetectedSeries['cadence'], PayCadence>> = {
  weekly: 'weekly',
  biweekly: 'biweekly',
  semimonthly: 'semimonthly',
  monthly: 'monthly',
};

function dayBefore(iso: string): string {
  return toISODate(addDays(parseISODate(iso)!, -1));
}

function payDaysFor(series: DetectedSeries, cadence: PayCadence): number[] | null {
  if (cadence === 'weekly' || cadence === 'biweekly') return [];
  const days = series.daysOfMonth;
  if (cadence === 'monthly') return days.length === 1 ? days : null;
  return days.length === 2 ? days : null;
}

export interface SetupProposal {
  proposal: BudgetProposal | null;
  warnings: string[];
}

/**
 * Builds ops from confirmed items only, ends first so replacements never
 * overlap. Ended and replaced items only ever end existing entries; they are
 * never added as active.
 */
export function buildSetupProposal(
  items: ReviewItem[],
  choices: ReviewChoices,
  budget: BudgetData,
  asOfISO: string,
): SetupProposal {
  const ends: BudgetOp[] = [];
  const updates: BudgetOp[] = [];
  const adds: BudgetOp[] = [];
  const warnings: string[] = [];
  const periodEnds = new Map<string, { personId: string; endISO: string; name: string }>();
  const billEnds = new Map<string, { endISO: string; name: string }>();
  const byId = new Map(items.map((item) => [item.series.id, item]));
  const endPeriod = (personId: string, periodId: string, endISO: string, name: string) => {
    const current = periodEnds.get(periodId);
    if (!current || endISO < current.endISO) periodEnds.set(periodId, { personId, endISO, name });
  };
  const endBill = (billId: string, endISO: string, name: string) => {
    const current = billEnds.get(billId);
    if (!current || endISO < current.endISO) billEnds.set(billId, { endISO, name });
  };

  for (const item of items) {
    const status = effectiveStatus(item, choices);
    if (!status || !item.label) continue;
    const { series, label } = item;
    const name = label.label;
    // A replaced item stops the day before its successor starts, so the two never overlap.
    const successor = item.replacedBy ? byId.get(item.replacedBy) : undefined;
    const stopISO = successor && successor.series.firstISO <= series.lastISO ? dayBefore(successor.series.firstISO) : series.lastISO;

    if (isBillKind(item.kind)) {
      const billId = matchedBillId(item, budget);
      const bill = budget.bills.find((entry) => entry.id === billId);
      if (status !== 'active') {
        if (bill && (!bill.endISO || bill.endISO > stopISO)) endBill(bill.id, stopISO, bill.name);
        continue;
      }
      if (bill) {
        const changes: Partial<BudgetOp> = {};
        if (bill.amountCents !== series.typicalCents) changes.amountCents = series.typicalCents;
        if (!bill.category && categoryOf(label)) changes.category = categoryOf(label)!;
        if (Object.keys(changes).length) {
          updates.push({ op: 'update_bill', targetId: bill.id, rationale: `Statements show ${name} at its current amount.`, ...changes });
        }
        continue;
      }
      const frequency = BILL_FREQUENCY[series.cadence];
      if (!frequency) {
        warnings.push(`${name}: ${series.cadence} charges can't be added as a bill.`);
        continue;
      }
      const replaced = items.find((other) => other.replacedBy === series.id);
      adds.push({
        op: 'add_bill',
        rationale: `${series.count} charges from ${series.firstISO} to ${series.lastISO}.${replaced?.label ? ` Replaces ${replaced.label.label}.` : ''}`,
        name,
        amountCents: series.typicalCents,
        dueDay: frequency === 'monthly' ? (series.daysOfMonth.at(-1) ?? Number(series.lastISO.slice(8))) : Number(series.lastISO.slice(8)),
        paidFrom: 'shared',
        frequency,
        ...(frequency === 'monthly' ? {} : { anchorISO: series.lastISO }),
        startISO: series.firstISO,
        ...(categoryOf(label) ? { category: categoryOf(label)! } : {}),
        ...(choices[series.id]?.keepBoth ? { confirmedConcurrent: true } : {}),
      });
      continue;
    }

    if (item.kind !== 'income') continue;
    const personId = label.personId;
    if (!personId || !budget.people.some((person) => person.id === personId)) {
      warnings.push(`${name}: choose whose pay this is.`);
      continue;
    }
    const periodId = matchedPeriodId(item, budget, asOfISO);
    const period = budget.people.find((person) => person.id === personId)?.payPeriods.find((entry) => entry.id === periodId);
    if (status !== 'active') {
      if (period && (!period.endISO || period.endISO > stopISO) && stopISO >= period.anchorISO) {
        endPeriod(personId, period.id, stopISO, period.label || name);
      }
      continue;
    }
    const cadence = PAY_CADENCE[series.cadence];
    const payDays = cadence ? payDaysFor(series, cadence) : null;
    if (!cadence || !payDays) {
      warnings.push(`${name}: pay schedule couldn't be read from statements.`);
      continue;
    }
    if (period && period.cadence === cadence && period.perPaycheckCents === series.typicalCents) continue;
    // Pay changed (or is new): the old period ends the day before the new pay starts.
    const startISO = period ? (series.amountChanges.at(-1)?.fromISO ?? series.firstISO) : series.firstISO;
    const stale = period ? [period] : openPeriods(budget, personId, startISO);
    if (stale.some((entry) => dayBefore(startISO) < entry.anchorISO)) {
      warnings.push(`${name}: pay change overlaps an existing pay period; edit it in Income.`);
      continue;
    }
    for (const entry of stale) endPeriod(personId, entry.id, dayBefore(startISO), entry.label || name);
    adds.push({
      op: 'add_pay_period',
      targetId: personId,
      rationale: `${series.count} deposits from ${series.firstISO} to ${series.lastISO}.`,
      name: label.employer?.trim() || name,
      cadence,
      anchorISO: startISO,
      ...(payDays.length ? { payDays } : {}),
      perPaycheckCents: series.typicalCents,
    });
  }

  for (const [periodId, end] of periodEnds) {
    ends.push({ op: 'end_pay_period', targetId: end.personId, periodId, endISO: end.endISO, rationale: `${end.name} pay stopped.` });
  }
  for (const [billId, end] of billEnds) {
    ends.push({ op: 'update_bill', targetId: billId, endISO: end.endISO, rationale: `${end.name} stopped.` });
  }
  const ops = [...ends, ...updates, ...adds];
  return {
    proposal: ops.length ? { summary: `Set up ${ops.length} change${ops.length === 1 ? '' : 's'} from statements.`, ops } : null,
    warnings,
  };
}
