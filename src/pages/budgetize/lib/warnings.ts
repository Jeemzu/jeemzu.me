import type { BudgetData } from '../types';
import { formatMoney } from './money';
import type { PlanStatus } from './planStatus';
import { parseISODate } from './recurrence';

export interface FundingWarning {
  severity: 'error' | 'warn';
  message: string;
}

function day(iso: string): string {
  const date = parseISODate(iso);
  return date ? new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).format(date) : iso;
}

/**
 * Every way the plan fails to add up, checked day by day: balances that go
 * negative or dip below the cushion, paychecks too small for their transfers,
 * and stretches with no pay entered. Errors come first.
 */
export function computeFundingWarnings(data: BudgetData, status: PlanStatus): FundingWarning[] {
  const warnings: FundingWarning[] = [];
  const name = (id: string) => data.people.find((p) => p.id === id)?.name ?? 'Someone';

  for (const account of status.accounts) {
    const label = account.key.startsWith('personal:') ? `${account.label}'s personal account` : `The ${account.label} account`;
    if (account.firstNegativeISO) {
      warnings.push({
        severity: account.key.startsWith('personal:') ? 'warn' : 'error',
        message: `${label} goes negative on ${day(account.firstNegativeISO)} (low ${formatMoney(account.lowCents)} on ${day(account.lowISO)}).`,
      });
    } else if (account.firstBelowCushionISO) {
      warnings.push({
        severity: 'warn',
        message: `${label} drops below its ${formatMoney(account.cushionCents)} cushion on ${day(account.firstBelowCushionISO)}.`,
      });
    }
  }

  for (const action of status.actions) {
    if (action.kind === 'personal-gap') {
      warnings.push({
        severity: 'error',
        message: `${name(action.personId)}'s paycheck on ${day(action.dateISO)} is ${formatMoney(action.shortCents)} short of their transfers.`,
      });
    } else if (action.kind === 'add-pay') {
      warnings.push({
        severity: 'warn',
        message: `${name(action.personId)} has no pay entered from ${day(action.fromISO)}, so no deposits are planned after that.`,
      });
    }
  }

  return warnings.sort((a, b) => Number(b.severity === 'error') - Number(a.severity === 'error'));
}