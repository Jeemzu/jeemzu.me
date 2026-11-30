import { describe, expect, it } from 'vitest';
import { budget, paidPerson } from '../testFixtures';
import { computePlanStatus } from './planStatus';
import { statusActions } from './statusView';

describe('statusActions', () => {
  it('lists urgent actions first and routes each to where it is resolved', () => {
    const data = budget({ people: [paidPerson('Alex', 2026, 200_000)] });
    const base = computePlanStatus(data, new Date(2026, 0, 7), 'suggested');
    const status = {
      ...base,
      actions: [
        { kind: 'add-pay' as const, personId: 'Alex', fromISO: '2027-01-01' },
        { kind: 'top-up' as const, account: 'autopay' as const, amountCents: 5_000, byISO: '2026-06-01' },
        { kind: 'update-transfer' as const, personId: 'Alex', account: 'shared' as const, fromCents: 10_000, toCents: 12_000 },
      ],
    };

    expect(statusActions(data, status).map(({ label, target, urgent }) => ({ label, target, urgent }))).toEqual([
      { label: "Change Alex's Essentials transfer from $100.00 to $120.00", target: 'plan', urgent: true },
      { label: "Add Alex's pay from Jan 1, 2027", target: 'income', urgent: false },
      { label: 'Move $50.00 into Auto-pay by Jun 1, 2026', target: 'plan', urgent: false },
    ]);
  });

  it('asks to review a pending statement setup before the plan is trusted', () => {
    const data = budget({
      people: [paidPerson('Alex', 2026, 200_000)],
      setupReview: { state: 'pending', checkedISO: '2026-01-07', driftCents: 4_200 },
    });
    const actions = statusActions(data, computePlanStatus(data, new Date(2026, 0, 7), 'suggested'));

    expect(actions[0]).toMatchObject({
      label: 'Review the $42.00 difference from recent statements',
      target: 'setup',
      urgent: true,
    });
  });
});
