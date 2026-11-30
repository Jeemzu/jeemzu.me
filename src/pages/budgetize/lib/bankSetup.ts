import type { BudgetData, PersonTransfer } from '../types';
import { formatMoney } from './money';
import { activePeriod, CADENCE_LABELS, paycheckOn } from './paySchedule';
import type { PlanAction } from './planStatus';
import { addDays } from './paydays';
import { parseISODate } from './recurrence';

export interface DepositSplit {
  personId: string;
  name: string;
  /** Cadence label of the pay in force at the start, or null when unknown. */
  cadence: string | null;
  essentialsCents: number;
  autopayCents: number;
  /** Typical paycheck minus the transfers; may be negative. */
  remainderCents: number | null;
}

export interface TopUpStep {
  account: 'Essentials' | 'Auto-pay';
  amountCents: number;
  byISO: string;
}

export interface BankSetup {
  splits: DepositSplit[];
  topUps: TopUpStep[];
  /** Copyable checklist. */
  text: string;
}

/** Next paycheck within 60 days, used as the typical remainder example. */
function typicalPaycheck(data: BudgetData, personIndex: number, start: Date): number | null {
  const person = data.people[personIndex];
  for (let d = 0; d < 60; d++) {
    const cents = paycheckOn(person, addDays(start, d));
    if (cents !== null && cents > 0) return cents;
  }
  return null;
}

function formatDay(iso: string): string {
  const date = parseISODate(iso);
  return date ? new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).format(date) : iso;
}

/**
 * Steps to copy into payroll or the bank: a direct-deposit split per person
 * (preferred, since that money never passes through personal checking) and any
 * one-time top-ups.
 */
export function buildBankSetup(
  data: BudgetData,
  start: Date,
  transfers: PersonTransfer[],
  actions: PlanAction[],
): BankSetup {
  const splits = data.people.map((person, i): DepositSplit => {
    const transfer = transfers[i];
    const period = activePeriod(person, start);
    const gross = typicalPaycheck(data, i, start);
    const essentialsCents = transfer?.essentialsPerPaycheckCents ?? 0;
    const autopayCents = transfer?.autopayPerPaycheckCents ?? 0;
    return {
      personId: person.id,
      name: person.name,
      cadence: period ? CADENCE_LABELS[period.cadence] : null,
      essentialsCents,
      autopayCents,
      remainderCents: gross === null ? null : gross - essentialsCents - autopayCents,
    };
  });
  const topUps = actions.flatMap((action): TopUpStep[] =>
    action.kind === 'top-up'
      ? [{ account: action.account === 'shared' ? 'Essentials' : 'Auto-pay', amountCents: action.amountCents, byISO: action.byISO }]
      : []);

  const lines: string[] = [];
  for (const split of splits) {
    const remainder = split.remainderCents === null ? 'the remainder' : `the remainder (~${formatMoney(split.remainderCents)})`;
    lines.push(
      `${split.name}: split direct deposit${split.cadence ? ` (${split.cadence.toLowerCase()})` : ''} — `
      + `${formatMoney(split.essentialsCents)} to Essentials, ${formatMoney(split.autopayCents)} to Auto-pay, ${remainder} to personal.`,
    );
  }
  for (const step of topUps) {
    lines.push(`One-time: move ${formatMoney(step.amountCents)} into ${step.account} by ${formatDay(step.byISO)}.`);
  }
  return { splits, topUps, text: lines.join('\n') };
}
