import { describe, expect, it } from 'vitest';
import { bill, budget, paidPerson } from '../testFixtures';
import { activeTransfers, computeFixedPlan } from './plan';

const JAN_1 = new Date(2026, 0, 1);

describe('computeFixedPlan', () => {
  it('spreads an annual bill evenly and covers it with a top-up or a raise', () => {
    const data = budget({
      people: [paidPerson('Alex', 2026, 200_000)],
      bills: [bill({ name: 'Insurance', amountCents: 520_000, dueDay: 1, frequency: 'annual', anchorISO: '2026-06-01' })],
    });
    const plan = computeFixedPlan(data, JAN_1, 'suggested');

    // 52 Wednesday paydays carry $5,200 at $100 each, but only 21 land before June 1.
    const topUp = plan.variants['top-up'].essentials;
    expect(topUp.perPaycheckCents).toEqual([10_000]);
    expect(topUp.topUpCents).toBe(310_000);
    expect(topUp.topUpByISO).toBe('2026-06-01');
    expect(topUp.lowCents).toBeGreaterThanOrEqual(0);

    const raise = plan.variants.raise.essentials;
    expect(raise.perPaycheckCents).toEqual([24_800]);
    expect(raise.topUpCents).toBe(0);
    expect(raise.lowCents).toBeGreaterThanOrEqual(0);
  });

  it('keeps every day at or above the cushion', () => {
    const data = budget({
      people: [paidPerson('Alex', 2026, 200_000)],
      bills: [bill({ name: 'Rent', amountCents: 100_000, dueDay: 15 })],
      planSettings: { essentialsCushionCents: 25_000, autopayCushionCents: 0, personalCushionCents: 0, smoothing: 'top-up' },
    });
    const plan = computeFixedPlan(data, JAN_1, 'suggested');
    for (const variant of Object.values(plan.variants)) {
      expect(variant.essentials.lowCents).toBeGreaterThanOrEqual(25_000);
      expect(variant.essentials.perPaycheckCents[0] % 100).toBe(0);
    }
  });

  it('limits the raise top-up to charges due before the first payday', () => {
    const data = budget({
      people: [paidPerson('Alex', 2026, 200_000)],
      bills: [bill({ name: 'Rent', amountCents: 100_000, dueDay: 1 })],
    });
    const plan = computeFixedPlan(data, JAN_1, 'suggested');
    expect(plan.variants.raise.essentials.topUpCents).toBe(100_000);
    expect(plan.variants.raise.essentials.topUpByISO).toBe('2026-01-01');
    expect(plan.variants['top-up'].essentials.topUpCents).toBeGreaterThanOrEqual(100_000);
  });

  it('honors locks and gives the rest to unlocked people', () => {
    const data = budget({
      people: [
        paidPerson('Alex', 2026, 200_000, { essentialsLockedPerPaycheckCents: 5_000 }),
        paidPerson('Sam', 2026, 200_000),
      ],
      bills: [bill({ name: 'Rent', amountCents: 100_000, dueDay: 20 })],
    });
    const { transfers } = computeFixedPlan(data, JAN_1, 'suggested').variants['top-up'];
    expect(transfers[0].essentialsPerPaycheckCents).toBe(5_000);
    // $12,000 a year minus Alex's 52 × $50 = $9,400 over 52 paydays.
    expect(transfers[1].essentialsPerPaycheckCents).toBe(18_100);
  });

  it('flags paychecks smaller than the transfers', () => {
    const data = budget({
      people: [paidPerson('Alex', 2026, 10_000)],
      bills: [bill({ name: 'Rent', amountCents: 100_000, dueDay: 20 })],
    });
    const variant = computeFixedPlan(data, JAN_1, 'suggested').variants['top-up'];
    expect(variant.personalGaps).toEqual([{ personId: 'Alex', shortCents: 13_100, dateISO: '2026-01-07' }]);
  });

  it('is deterministic', () => {
    const data = budget({
      people: [paidPerson('Alex', 2026, 200_000)],
      bills: [bill({ name: 'Rent', amountCents: 100_000, dueDay: 3 })],
    });
    expect(computeFixedPlan(data, JAN_1, 'suggested')).toEqual(computeFixedPlan(data, JAN_1, 'suggested'));
  });
});

describe('activeTransfers', () => {
  it('uses confirmed transfers and falls back to the recommendation per person', () => {
    const data = budget({
      people: [paidPerson('Alex', 2026, 200_000), paidPerson('Sam', 2026, 200_000)],
      bills: [bill({ name: 'Rent', amountCents: 100_000, dueDay: 20 })],
      confirmedPlan: {
        confirmedISO: '2026-01-01',
        smoothing: 'top-up',
        transfers: [{ personId: 'Alex', essentialsPerPaycheckCents: 1, autopayPerPaycheckCents: 2 }],
      },
    });
    const plan = computeFixedPlan(data, JAN_1, 'suggested');
    const transfers = activeTransfers(data, plan);
    expect(transfers[0]).toEqual({ personId: 'Alex', essentialsPerPaycheckCents: 1, autopayPerPaycheckCents: 2 });
    expect(transfers[1]).toEqual(plan.variants['top-up'].transfers[1]);
  });
});
