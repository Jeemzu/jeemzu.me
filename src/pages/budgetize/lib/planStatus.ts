import type { AccountSource, BudgetData, DebtPaymentStrategy, PersonTransfer } from '../types';
import { addDays, daysBetween } from './paydays';
import { incomeKnownOn, paycheckOn } from './paySchedule';
import { activeTransfers, computeFixedPlan, recommendedVariant, type FixedPlan } from './plan';
import { computeDailyForecast, type AccountWeek, type ProjectionDay } from './projection';
import { parseISODate } from './recurrence';

export type AccountKey = 'shared' | 'autopay' | `personal:${string}`;

export interface AccountStatus {
  key: AccountKey;
  label: string;
  cushionCents: number;
  /** Lowest balance, before any same-day deposits land. */
  lowCents: number;
  lowISO: string;
  firstBelowCushionISO: string | null;
  firstNegativeISO: string | null;
}

export type PlanAction =
  | { kind: 'confirm-plan' }
  | {
    kind: 'update-transfer';
    personId: string;
    account: AccountSource;
    fromCents: number;
    toCents: number;
  }
  | { kind: 'top-up'; account: AccountSource; amountCents: number; byISO: string }
  | { kind: 'personal-gap'; personId: string; shortCents: number; dateISO: string }
  | { kind: 'add-pay'; personId: string; fromISO: string }
  /** Setup from statements missed recent history; the plan isn't trusted until accepted. */
  | { kind: 'review-setup'; driftCents: number };

export interface SafeToSpend {
  personId: string;
  cents: number;
  /** Next payday, or null when none is known in the horizon. */
  untilISO: string | null;
}

export interface PlanStatus {
  plan: FixedPlan;
  transfers: PersonTransfer[];
  days: ProjectionDay[];
  /** True when no bill account dips below its cushion and nothing needs doing soon. */
  onTrack: boolean;
  /** Last day both bill accounts stay at or above zero; the horizon end when they always do. */
  coveredThroughISO: string;
  /** Essentials, auto-pay, then each personal account. */
  accounts: AccountStatus[];
  actions: PlanAction[];
  safeToSpend: SafeToSpend[];
}

/** Top-ups due within this many days count as needing action now. */
export const ACTION_WINDOW_DAYS = 14;

function accountStatus(
  days: ProjectionDay[],
  key: AccountKey,
  label: string,
  cushionCents: number,
  pick: (day: ProjectionDay) => AccountWeek,
): AccountStatus {
  let lowCents = Number.POSITIVE_INFINITY;
  let lowISO = days[0]?.dateISO ?? '';
  let firstBelowCushionISO: string | null = null;
  let firstNegativeISO: string | null = null;
  for (const day of days) {
    const account = pick(day);
    const preDeposit = account.endBalanceCents - account.depositCents;
    const low = Math.min(preDeposit, account.endBalanceCents);
    if (low < lowCents) {
      lowCents = low;
      lowISO = day.dateISO;
    }
    if (low < cushionCents && !firstBelowCushionISO) firstBelowCushionISO = day.dateISO;
    if (low < 0 && !firstNegativeISO) firstNegativeISO = day.dateISO;
  }
  return {
    key,
    label,
    cushionCents,
    lowCents: Number.isFinite(lowCents) ? lowCents : 0,
    lowISO,
    firstBelowCushionISO,
    firstNegativeISO,
  };
}

function maxDeficit(days: ProjectionDay[], pick: (day: ProjectionDay) => AccountWeek, cushion: number): number {
  let worst = 0;
  for (const day of days) {
    const account = pick(day);
    worst = Math.max(worst, cushion - (account.endBalanceCents - account.depositCents));
  }
  return worst;
}

function safeToSpend(data: BudgetData, days: ProjectionDay[]): SafeToSpend[] {
  return data.people.map((person, i) => {
    const next = days.findIndex((day, n) => n > 0 && day.paid[i]);
    const window = next === -1 ? days : days.slice(0, next + 1);
    let low = Number.POSITIVE_INFINITY;
    window.forEach((day, n) => {
      const account = day.personal[i];
      const balance = n === next ? account.endBalanceCents - account.depositCents : account.endBalanceCents;
      low = Math.min(low, balance);
    });
    if (!Number.isFinite(low)) low = person.personalBalanceCents;
    return {
      personId: person.id,
      cents: Math.max(0, low - data.planSettings.personalCushionCents),
      untilISO: next === -1 ? null : days[next].dateISO,
    };
  });
}

/**
 * Everything the landing view needs: whether the bill accounts stay covered for
 * the next 12 months on the transfers actually in use, the lowest point of every
 * account (checked daily), and the few actions that need the user.
 */
export function computePlanStatus(
  data: BudgetData,
  start: Date,
  strategy: DebtPaymentStrategy = data.debtStrategy,
  plan: FixedPlan = computeFixedPlan(data, start, strategy),
): PlanStatus {
  const transfers = activeTransfers(data, plan);
  const startDate = new Date(start.getFullYear(), start.getMonth(), start.getDate());
  const endDate = parseISODate(plan.endISO) ?? addDays(startDate, 364);
  const dayCount = daysBetween(startDate, endDate) + 1;
  const days = computeDailyForecast(data, startDate, dayCount, strategy, transfers);
  const settings = data.planSettings;
  const recommended = recommendedVariant(data, plan);

  const billAccounts = [
    { account: 'shared' as const, label: 'Essentials', cushion: settings.essentialsCushionCents,
      pick: (day: ProjectionDay) => day.essentials, recommended: recommended.essentials },
    { account: 'autopay' as const, label: 'Auto-pay', cushion: settings.autopayCushionCents,
      pick: (day: ProjectionDay) => day.autopay, recommended: recommended.autopay },
  ];
  const accounts: AccountStatus[] = [
    ...billAccounts.map((a) => accountStatus(days, a.account, a.label, a.cushion, a.pick)),
    ...data.people.map((person, i) =>
      accountStatus(days, `personal:${person.id}`, person.name, settings.personalCushionCents, (day) => day.personal[i])),
  ];

  const actions: PlanAction[] = [];
  if (data.setupReview?.state === 'pending') {
    actions.push({ kind: 'review-setup', driftCents: data.setupReview.driftCents });
  }
  if (!data.confirmedPlan) {
    actions.push({ kind: 'confirm-plan' });
    for (const a of billAccounts) {
      if (a.recommended.topUpCents > 0 && a.recommended.topUpByISO) {
        actions.push({ kind: 'top-up', account: a.account, amountCents: a.recommended.topUpCents, byISO: a.recommended.topUpByISO });
      }
    }
  } else {
    billAccounts.forEach((a, n) => {
      const status = accounts[n];
      if (!status.firstBelowCushionISO) return;
      const raises = data.people.flatMap((person, p) => {
        const current = a.account === 'shared'
          ? transfers[p].essentialsPerPaycheckCents : transfers[p].autopayPerPaycheckCents;
        const target = a.recommended.perPaycheckCents[p];
        return target > current
          ? [{ kind: 'update-transfer' as const, personId: person.id, account: a.account, fromCents: current, toCents: target }]
          : [];
      });
      actions.push(...raises);
      if (raises.length === 0) {
        actions.push({
          kind: 'top-up',
          account: a.account,
          amountCents: maxDeficit(days, a.pick, a.cushion),
          byISO: status.firstBelowCushionISO,
        });
      }
    });
  }

  data.people.forEach((person, i) => {
    const carve = transfers[i].essentialsPerPaycheckCents + transfers[i].autopayPerPaycheckCents;
    let gap: { shortCents: number; dateISO: string } | null = null;
    let unknownISO: string | null = null;
    for (let n = 0; n < days.length; n++) {
      const day = days[n];
      const date = addDays(startDate, n);
      if (!unknownISO && !incomeKnownOn(person, date)) unknownISO = day.dateISO;
      if (!day.paid[i]) continue;
      const short = carve - (paycheckOn(person, date) ?? 0);
      if (short > 0 && (!gap || short > gap.shortCents)) gap = { shortCents: short, dateISO: day.dateISO };
    }
    if (gap) actions.push({ kind: 'personal-gap', personId: person.id, ...gap });
    if (unknownISO) actions.push({ kind: 'add-pay', personId: person.id, fromISO: unknownISO });
  });

  const firstNegative = accounts.slice(0, 2)
    .map((a) => a.firstNegativeISO)
    .filter((iso): iso is string => iso !== null)
    .sort()[0];
  const coveredThroughISO = firstNegative
    ? days[Math.max(0, days.findIndex((day) => day.dateISO === firstNegative) - 1)].dateISO
    : plan.endISO;

  const soon = soonISO(days, plan.endISO);
  const dips = accounts.slice(0, 2).some((a) => a.firstBelowCushionISO !== null && a.firstBelowCushionISO <= soon);

  return {
    plan,
    transfers,
    days,
    onTrack: !actions.some((action) => urgentBy(action, soon)) && !dips,
    coveredThroughISO,
    accounts,
    actions,
    safeToSpend: safeToSpend(data, days),
  };
}

function soonISO(days: ProjectionDay[], fallbackISO: string): string {
  return days[Math.min(days.length - 1, ACTION_WINDOW_DAYS)]?.dateISO ?? fallbackISO;
}

function urgentBy(action: PlanAction, soon: string): boolean {
  if (action.kind === 'top-up') return action.byISO <= soon;
  return action.kind !== 'add-pay';
}

/** True when the action needs doing within the action window. */
export function isUrgent(action: PlanAction, status: PlanStatus): boolean {
  return urgentBy(action, soonISO(status.days, status.plan.endISO));
}
