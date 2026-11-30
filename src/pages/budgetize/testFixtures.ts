import type { Bill, BudgetData, DebtAccount, MonthlyIncome, PayPeriod, PersonIncome } from './types';
import { emptyBudget, monthlyRecurrence } from './types';
import { getPaydays, toISODate } from './lib/paydays';

/** A full calendar year of identical gross paychecks, with counts from the Wednesday calendar. */
export function yearSchedule(year: number, perPaycheckCents: number): MonthlyIncome[] {
  return Array.from({ length: 12 }, (_, month) => ({
    year,
    month,
    paycheckCount: getPaydays(year, month).length,
    perPaycheckCents,
  }));
}

export function payPeriod(partial: Partial<PayPeriod> & Pick<PayPeriod, 'anchorISO' | 'perPaycheckCents'>): PayPeriod {
  return {
    id: `${partial.anchorISO}-${partial.cadence ?? 'weekly'}`,
    label: '',
    cadence: 'weekly',
    endISO: null,
    payDays: [],
    ...partial,
  };
}

export function person(
  partial: Partial<PersonIncome> & Pick<PersonIncome, 'name'>,
): PersonIncome {
  return {
    id: partial.name,
    payPeriods: [],
    personalBalanceCents: 0,
    ...partial,
  };
}

/** Person paid `perPaycheckCents` every Wednesday of `year`. */
export function paidPerson(
  name: string,
  year: number,
  perPaycheckCents: number,
  partial: Partial<PersonIncome> = {},
): PersonIncome {
  const firstWednesday = new Date(year, 0, getPaydays(year, 0)[0]);
  return person({
    name,
    payPeriods: [payPeriod({ anchorISO: toISODate(firstWednesday), endISO: `${year}-12-31`, perPaycheckCents })],
    ...partial,
  });
}

/** An empty budget with overrides, plan cushions zeroed unless given. */
export function budget(partial: Partial<BudgetData> = {}): BudgetData {
  const base = emptyBudget();
  return {
    ...base,
    planSettings: { ...base.planSettings, essentialsCushionCents: 0, autopayCushionCents: 0, personalCushionCents: 0 },
    ...partial,
  };
}

export function bill(
  partial: Partial<Bill> & Pick<Bill, 'name' | 'amountCents' | 'dueDay'>,
): Bill {
  return { id: partial.name, paidFrom: 'shared', ...monthlyRecurrence(), ...partial };
}

export function debt(
  partial: Partial<DebtAccount> & Pick<DebtAccount, 'name' | 'minPaymentCents'>,
): DebtAccount {
  return {
    id: partial.name,
    balanceCents: 0,
    suggestedPaymentCents: null,
    hasPromotion: false,
    interestRateBps: null,
    promoEndISO: null,
    postPromoRateBps: null,
    dueDay: 1,
    paidFrom: 'autopay',
    ...monthlyRecurrence(),
    ...partial,
  };
}