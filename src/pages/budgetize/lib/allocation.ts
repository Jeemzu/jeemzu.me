import type { AccountSource, BudgetData, DebtPaymentStrategy, MonthRef, PersonTransfer } from '../types';
import { daysInMonth } from './paydays';
import { entriesOn } from './ledger';
import { monthIncome } from './paySchedule';
import { activeTransfers, computeFixedPlan } from './plan';
import { resolveProjectionStart } from './recurrence';

export { splitProportionally } from './contributions';

export interface AccountNeed {
  billsCents: number;
  debtCents: number;
  oneOffCents: number;
  totalCents: number;
}

export function emptyNeed(): AccountNeed {
  return { billsCents: 0, debtCents: 0, oneOffCents: 0, totalCents: 0 };
}

export function addToNeed(need: AccountNeed, kind: 'bill' | 'debt' | 'one-off' | 'personal-expense', cents: number): void {
  if (kind === 'bill') need.billsCents += cents;
  else if (kind === 'debt') need.debtCents += cents;
  else need.oneOffCents += cents;
  need.totalCents += cents;
}

/** What an account is charged in a month: stated amounts after overrides and date windows, plus one-off expenses. */
export function monthNeed(
  data: BudgetData,
  paidFrom: AccountSource,
  ref: MonthRef,
  strategy: DebtPaymentStrategy = 'suggested',
): AccountNeed {
  const need = emptyNeed();
  const days = daysInMonth(ref.year, ref.month);
  for (let day = 1; day <= days; day++) {
    for (const entry of entriesOn(data, new Date(ref.year, ref.month, day), strategy).outflows) {
      if (entry.source === paidFrom) addToNeed(need, entry.kind, entry.amountCents);
    }
  }
  return need;
}

export interface PersonMonthAllocation {
  personId: string;
  name: string;
  /** False when the person has no schedule entry for this month; every amount is then 0. */
  hasIncome: boolean;
  paycheckCount: number;
  grossPerPaycheckCents: number;
  grossMonthlyCents: number;
  autopayPerPaycheckCents: number;
  essentialsPerPaycheckCents: number;
  /** Whatever is left of the paycheck after the auto-pay and essentials carve-outs; may go negative. */
  personalPerPaycheckCents: number;
}

export interface MonthAllocation {
  month: MonthRef;
  /** True when at least one person has income data for this month. */
  hasIncome: boolean;
  autopayNeed: AccountNeed;
  essentialsNeed: AccountNeed;
  autopayNeedCents: number;
  essentialsNeedCents: number;
  grossMonthlyCents: number;
  people: PersonMonthAllocation[];
}

/**
 * One month of each person's pay split into the fixed transfers and the
 * personal remainder. People with no pay period covering the month contribute
 * nothing so views can leave them blank rather than guessing.
 */
export function allocateMonth(
  data: BudgetData,
  ref: MonthRef,
  strategy: DebtPaymentStrategy,
  transfers: PersonTransfer[],
): MonthAllocation {
  const incomes = data.people.map((person) => monthIncome(person, ref));
  const hasIncome = incomes.some((income) => income.known);
  const autopayNeed = monthNeed(data, 'autopay', ref, strategy);
  const essentialsNeed = monthNeed(data, 'shared', ref, strategy);

  const people: PersonMonthAllocation[] = data.people.map((person, i) => {
    const income = incomes[i];
    const transfer = transfers[i];
    if (!income.known) {
      return {
        personId: person.id,
        name: person.name,
        hasIncome: false,
        paycheckCount: 0,
        grossPerPaycheckCents: 0,
        grossMonthlyCents: 0,
        autopayPerPaycheckCents: 0,
        essentialsPerPaycheckCents: 0,
        personalPerPaycheckCents: 0,
      };
    }
    const autopayPerPaycheckCents = transfer?.autopayPerPaycheckCents ?? 0;
    const essentialsPerPaycheckCents = transfer?.essentialsPerPaycheckCents ?? 0;
    return {
      personId: person.id,
      name: person.name,
      hasIncome: true,
      paycheckCount: income.paycheckCount,
      grossPerPaycheckCents: income.perPaycheckCents,
      grossMonthlyCents: income.grossCents,
      autopayPerPaycheckCents,
      essentialsPerPaycheckCents,
      personalPerPaycheckCents:
        income.perPaycheckCents - autopayPerPaycheckCents - essentialsPerPaycheckCents,
    };
  });

  return {
    month: ref,
    hasIncome,
    autopayNeed,
    essentialsNeed,
    autopayNeedCents: autopayNeed.totalCents,
    essentialsNeedCents: essentialsNeed.totalCents,
    grossMonthlyCents: incomes.reduce((sum, income) => sum + income.grossCents, 0),
    people,
  };
}

export type AllocationResolver = (ref: MonthRef) => MonthAllocation;

/**
 * Memoized `allocateMonth`. Without explicit transfers it uses the active ones
 * (confirmed, else recommended) planned from the budget's projection start.
 */
export function createAllocator(
  data: BudgetData,
  strategy: DebtPaymentStrategy = data.debtStrategy,
  transfers: PersonTransfer[] = activeTransfers(
    data, computeFixedPlan(data, resolveProjectionStart(data.projectionStartISO), strategy)),
): AllocationResolver {
  const cache = new Map<string, MonthAllocation>();
  return (ref: MonthRef): MonthAllocation => {
    const key = `${ref.year}-${ref.month}`;
    let allocation = cache.get(key);
    if (!allocation) {
      allocation = allocateMonth(data, ref, strategy, transfers);
      cache.set(key, allocation);
    }
    return allocation;
  };
}
