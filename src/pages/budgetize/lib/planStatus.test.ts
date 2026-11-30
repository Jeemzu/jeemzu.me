import { describe, expect, it } from 'vitest';
import { bill, budget, paidPerson } from '../testFixtures';
import { computePlanStatus } from './planStatus';
import { buildBankSetup } from './bankSetup';

const WED_JAN_7 = new Date(2026, 0, 7);
const confirmed = (essentialsPerPaycheckCents: number) => ({
  confirmedISO: '2026-01-01',
  smoothing: 'top-up' as const,
  transfers: [{ personId: 'Alex', essentialsPerPaycheckCents, autopayPerPaycheckCents: 0 }],
});

describe('computePlanStatus', () => {
  it('catches a mid-week dip even when the week ends positive', () => {
    const data = budget({
      people: [paidPerson('Alex', 2026, 200_000)],
      bills: [bill({ name: 'Rent', amountCents: 50_000, dueDay: 9 })],
      oneOffs: [{ id: 'gift', kind: 'income', name: 'Gift', amountCents: 40_000, dateISO: '2026-01-12', account: 'shared', personId: null, note: '' }],
      confirmedPlan: confirmed(20_000),
    });
    const status = computePlanStatus(data, WED_JAN_7, 'suggested');
    expect(status.accounts[0].firstNegativeISO).toBe('2026-01-09');
    expect(status.coveredThroughISO).toBe('2026-01-08');
    expect(status.onTrack).toBe(false);
  });

  it('asks to raise a confirmed transfer that no longer covers the bills', () => {
    const data = budget({
      people: [paidPerson('Alex', 2026, 200_000)],
      bills: [bill({ name: 'Rent', amountCents: 100_000, dueDay: 20 })],
      confirmedPlan: confirmed(0),
    });
    const status = computePlanStatus(data, WED_JAN_7, 'suggested');
    expect(status.actions).toContainEqual({
      kind: 'update-transfer',
      personId: 'Alex',
      account: 'shared',
      fromCents: 0,
      toCents: status.plan.variants['top-up'].essentials.perPaycheckCents[0],
    });
  });

  it('asks for confirmation before a plan is in use', () => {
    const data = budget({ people: [paidPerson('Alex', 2026, 200_000)] });
    const status = computePlanStatus(data, WED_JAN_7, 'suggested');
    expect(status.actions[0]).toEqual({ kind: 'confirm-plan' });
    expect(status.onTrack).toBe(false);
  });

  it('reports safe-to-spend as the lowest personal balance before the next payday, minus the cushion', () => {
    const base = budget();
    const data = budget({
      people: [paidPerson('Alex', 2026, 100_000, { personalBalanceCents: 50_000 })],
      personalExpenses: [{ id: 'tv', name: 'TV', amountCents: 30_000, dateISO: '2026-01-10', frequency: 'once', endISO: null, personId: 'Alex' }],
      planSettings: { ...base.planSettings, personalCushionCents: 5_000 },
    });
    const status = computePlanStatus(data, new Date(2026, 0, 8), 'suggested');
    expect(status.safeToSpend).toEqual([{ personId: 'Alex', cents: 15_000, untilISO: '2026-01-14' }]);
  });
});

describe('buildBankSetup', () => {
  it('lists a direct-deposit split per person and any one-time top-ups', () => {
    const data = budget({ people: [paidPerson('Alex', 2026, 200_000)] });
    const setup = buildBankSetup(
      data,
      WED_JAN_7,
      [{ personId: 'Alex', essentialsPerPaycheckCents: 50_000, autopayPerPaycheckCents: 30_000 }],
      [{ kind: 'top-up', account: 'shared', amountCents: 10_000, byISO: '2026-01-20' }],
    );
    expect(setup.splits[0]).toMatchObject({ essentialsCents: 50_000, autopayCents: 30_000, remainderCents: 120_000 });
    expect(setup.text.split('\n')).toEqual([
      'Alex: split direct deposit (weekly) — $500.00 to Essentials, $300.00 to Auto-pay, the remainder (~$1,200.00) to personal.',
      'One-time: move $100.00 into Essentials by Jan 20, 2026.',
    ]);
  });
});
