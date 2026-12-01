import type { BudgetData } from '../types';
import { formatISODay } from './dates';
import { formatMoney } from './money';
import { isUrgent, type PlanAction, type PlanStatus } from './planStatus';

/** Where an action gets resolved: the fixed-plan card, the income editor, or statement setup. */
export type ActionTarget = 'plan' | 'income' | 'setup' | 'check-in';

export interface StatusAction {
  key: string;
  label: string;
  target: ActionTarget;
  urgent: boolean;
}

const ACCOUNT_LABEL = { shared: 'Essentials', autopay: 'Auto-pay' } as const;

function describe(action: PlanAction, name: (id: string) => string): Omit<StatusAction, 'key' | 'urgent'> {
  switch (action.kind) {
    case 'confirm-plan':
      return { label: 'Confirm the fixed transfers', target: 'plan' };
    case 'update-transfer':
      return {
        label: `Change ${name(action.personId)}'s ${ACCOUNT_LABEL[action.account]} transfer from ${formatMoney(action.fromCents)} to ${formatMoney(action.toCents)}`,
        target: 'plan',
      };
    case 'top-up':
      return {
        label: `Move ${formatMoney(action.amountCents)} into ${ACCOUNT_LABEL[action.account]} by ${formatISODay(action.byISO)}`,
        target: 'plan',
      };
    case 'personal-gap':
      return {
        label: `${name(action.personId)}'s paycheck on ${formatISODay(action.dateISO)} is ${formatMoney(action.shortCents)} short of their transfers`,
        target: 'plan',
      };
    case 'add-pay':
      return { label: `Add ${name(action.personId)}'s pay from ${formatISODay(action.fromISO)}`, target: 'income' };
    case 'review-setup':
      return { label: `Review the ${formatMoney(action.driftCents)} difference from recent statements`, target: 'setup' };
  }
}

/** Pending actions as display rows, urgent ones first and otherwise in plan order. */
export function statusActions(data: BudgetData, status: PlanStatus): StatusAction[] {
  const name = (id: string) => data.people.find((p) => p.id === id)?.name ?? 'Someone';
  return status.actions
    .map((action, i) => ({
      key: `${action.kind}:${i}`,
      urgent: isUrgent(action, status),
      ...describe(action, name),
    }))
    .sort((a, b) => Number(b.urgent) - Number(a.urgent));
}
