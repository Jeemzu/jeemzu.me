import { describe, expect, it } from 'vitest';
import { computeFundingWarnings } from './warnings';
import { computePlanStatus } from './planStatus';
import { computeProjection } from './projection';
import type { BudgetData, OneOffEvent } from '../types';
import { bill, budget, paidPerson, payPeriod, person } from '../testFixtures';

// Friday Sep 25 2026; the first Wednesday payday in range is Sep 30.
const start = new Date(2026, 8, 25);

function warningsFor(data: BudgetData) {
  return computeFundingWarnings(data, computePlanStatus(data, start, 'suggested'));
}

function openEnded(name: string, perPaycheckCents: number) {
  return person({ name, payPeriods: [payPeriod({ anchorISO: '2026-09-02', perPaycheckCents })] });
}

function oneOff(partial: Pick<OneOffEvent, 'id' | 'kind' | 'amountCents' | 'dateISO'>): OneOffEvent {
  return { name: partial.id, account: 'shared', personId: null, note: '', ...partial };
}

describe('computeFundingWarnings', () => {
  it('stays silent when every account is funded', () => {
    const clean = budget({
      people: [openEnded('A', 500_00)],
      bills: [bill({ name: 'Electric', amountCents: 400_00, dueDay: 15, paidFrom: 'autopay' })],
      essentialsBalanceCents: 5000_00,
      autopayBalanceCents: 500_00,
    });
    expect(warningsFor(clean)).toEqual([]);
  });

  it('warns about stretches with no pay entered', () => {
    const nextYearOnly = budget({
      people: [paidPerson('A', 2027, 500_00)],
      essentialsBalanceCents: 5000_00,
    });
    expect(warningsFor(nextYearOnly)).toContainEqual({
      severity: 'warn',
      message: 'A has no pay entered from Sep 25, 2026, so no deposits are planned after that.',
    });
  });

  it('errors when a paycheck cannot cover its transfers and lists errors first', () => {
    const tight = budget({
      people: [openEnded('A', 50_00)],
      confirmedPlan: {
        confirmedISO: '2026-09-25',
        smoothing: 'top-up',
        transfers: [{ personId: 'A', essentialsPerPaycheckCents: 100_00, autopayPerPaycheckCents: 0 }],
      },
    });
    const warnings = warningsFor(tight);
    expect(warnings[0]).toEqual({
      severity: 'error',
      message: "A's paycheck on Sep 30, 2026 is $50.00 short of their transfers.",
    });
    expect(warnings).toContainEqual(expect.objectContaining({
      severity: 'warn',
      message: expect.stringContaining("A's personal account goes negative on Sep 30, 2026"),
    }));
  });

  it('reports a mid-week dip below zero even when the week ends positive', () => {
    const dip = budget({
      oneOffs: [
        oneOff({ id: 'Repair', kind: 'expense', amountCents: 100_00, dateISO: '2026-10-01' }),
        oneOff({ id: 'Refund', kind: 'income', amountCents: 200_00, dateISO: '2026-10-05' }),
      ],
    });
    const week = computeProjection(dip, start, 2, 'suggested', []).weeks[1];
    expect(week.startISO).toBe('2026-09-30');
    expect(week.essentials.endBalanceCents).toBe(100_00);
    expect(warningsFor(dip)).toContainEqual(expect.objectContaining({
      severity: 'error',
      message: expect.stringContaining('The Essentials account goes negative on Oct 1, 2026'),
    }));
  });

  it('warns when a bill account dips below its cushion without going negative', () => {
    const low = budget({
      essentialsBalanceCents: 50_00,
      planSettings: { ...budget().planSettings, essentialsCushionCents: 100_00 },
    });
    expect(warningsFor(low)).toEqual([{
      severity: 'warn',
      message: 'The Essentials account drops below its $100.00 cushion on Sep 25, 2026.',
    }]);
  });

  it('stays quiet when there are no people or charges', () => {
    expect(warningsFor(budget())).toEqual([]);
  });
});