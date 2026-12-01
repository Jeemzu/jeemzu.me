import { describe, expect, it } from 'vitest';
import { emptyBudget } from '../types';
import type { ProjectionDay } from './projection';
import { accountBalance, entriesForAccount } from './timeline';

const day: ProjectionDay = {
  dateISO: '2026-01-05',
  isPayday: false,
  paid: [false],
  incomeKnown: true,
  personal: [{ depositCents: 0, outflowCents: 250, endBalanceCents: 750 }],
  contributions: [{ essentialsCents: 0, autopayCents: 0 }],
  essentials: { depositCents: 0, outflowCents: 100, endBalanceCents: 900 },
  autopay: { depositCents: 0, outflowCents: 50, endBalanceCents: 950 },
  outflows: [
    { kind: 'bill', targetId: 'rent', name: 'Rent', amountCents: 100, dateISO: '2026-01-05', source: 'shared', personId: null },
    { kind: 'personal-expense', targetId: 'food', name: 'Food', amountCents: 250, dateISO: '2026-01-05', source: 'personal', personId: 'p1' },
  ],
  inflows: [
    { kind: 'one-off', targetId: 'refund', name: 'Refund', amountCents: 500, dateISO: '2026-01-05', source: 'autopay', personId: null },
  ],
};

describe('timeline view model', () => {
  it('filters both deposits and charges to the selected account', () => {
    expect(entriesForAccount(day, 'shared').map((entry) => entry.targetId)).toEqual(['rent']);
    expect(entriesForAccount(day, 'autopay').map((entry) => entry.targetId)).toEqual(['refund']);
    expect(entriesForAccount(day, 'personal:p1').map((entry) => entry.targetId)).toEqual(['food']);
  });

  it('returns the selected personal balance and handles unknown accounts', () => {
    const data = {
      ...emptyBudget(),
      people: [{ id: 'p1', name: 'Alex', payPeriods: [], personalBalanceCents: 0 }],
    };

    expect(accountBalance(day, data, 'personal:p1')?.endBalanceCents).toBe(750);
    expect(accountBalance(day, data, 'personal:missing')).toBeNull();
  });
});
