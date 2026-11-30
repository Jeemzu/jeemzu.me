import { describe, expect, it } from 'vitest';
import { allocateMonth, createAllocator } from './allocation';
import { unlockedShares } from './contributions';
import { computeFixedPlan } from './plan';
import { computeProjection } from './projection';
import { computeMonthSummary } from './schedule';
import type { PersonTransfer } from '../types';
import { bill, budget, paidPerson, person } from '../testFixtures';
import { getPaydays } from './paydays';

const start = new Date(2027, 0, 1);
const autopayBudget = (need = 100000) => budget({
  people: [
    paidPerson('A', 2027, 100000, { autopayLockedPerPaycheckCents: 5000 }),
    paidPerson('B', 2027, 100000),
    paidPerson('C', 2027, 300000),
  ],
  bills: [bill({ name: 'Bill', amountCents: need, dueDay: 29, paidFrom: 'autopay' })],
});
const transfer = (personId: string, autopay: number, essentials = 0): PersonTransfer => ({
  personId, autopayPerPaycheckCents: autopay, essentialsPerPaycheckCents: essentials,
});

describe('fixed per-paycheck contributions', () => {
  it('keeps locks and splits the rest proportionally among unlocked people in whole dollars', () => {
    const plan = computeFixedPlan(autopayBudget(), start).variants['top-up'];
    // 52 Wednesdays cover $12,000 of charges; A's lock carries $2,600, B and C split the rest 1:3.
    expect(plan.transfers.map((t) => t.autopayPerPaycheckCents)).toEqual([5000, 4600, 13600]);
    expect(plan.transfers.map((t) => t.essentialsPerPaycheckCents)).toEqual([0, 0, 0]);
  });

  it('keeps all-locked amounts and asks for a top-up to cover the remainder', () => {
    const data = { ...autopayBudget(), people: [paidPerson('A', 2027, 100000, { autopayLockedPerPaycheckCents: 5000 })] };
    const plan = computeFixedPlan(data, start);
    const autopay = plan.variants['top-up'].autopay;
    expect(autopay.fixedByLocks).toBe(true);
    expect(autopay.perPaycheckCents).toEqual([5000]);
    expect(autopay.topUpByISO).toBe('2027-01-29');
    // Dec 29 charge clears before that day's deposit: 12 bills less 51 deposits.
    expect(autopay.topUpCents).toBe(1200000 - 51 * 5000);
    expect(plan.variants.raise.autopay).toEqual(autopay);
  });

  it('treats a zero lock as locked, excludes absent income, and splits zero-weight eligible shares equally', () => {
    expect(unlockedShares(100, [10, 0, 0, 50], [true, true, true, false], [0, null, null, null]))
      .toEqual([0, 50, 50, 0]);
    const data = { ...autopayBudget(), people: [
      paidPerson('A', 2027, 100000, { autopayLockedPerPaycheckCents: 0 }),
      paidPerson('B', 2027, 100000),
      person({ name: 'Absent', autopayLockedPerPaycheckCents: 99999 }),
    ] };
    const transfers = computeFixedPlan(data, start).variants['top-up'].transfers;
    expect(transfers.map((t) => t.autopayPerPaycheckCents).slice(0, 2)).toEqual([0, 23100]);
    const allocation = allocateMonth(data, { year: 2027, month: 0 }, 'suggested', transfers);
    expect(allocation.people.map((p) => p.autopayPerPaycheckCents)).toEqual([0, 23100, 0]);
    expect(allocation.people[2].hasIncome).toBe(false);
  });

  it('deposits the exact transfer on every payday in four- and five-Wednesday months', () => {
    for (const month of [6, 9]) {
      const paydays = getPaydays(2026, month);
      const data = budget({
        people: [paidPerson('A', 2026, 100000), paidPerson('B', 2026, 100000)],
      });
      const transfers = [transfer('A', 20001, 10003), transfer('B', 7000)];
      const allocationFor = createAllocator(data, 'suggested', transfers);
      const allocation = allocationFor({ year: 2026, month });
      expect(allocation.people[0].paycheckCount).toBe(paydays.length);
      const summary = computeMonthSummary(data, 2026, month, 'suggested', allocationFor);
      expect(summary.accounts.autopay.depositsCents).toBe((20001 + 7000) * paydays.length);

      const planStart = new Date(2026, month, 1);
      const projection = computeProjection(data, planStart, 6, 'suggested', transfers);
      const days = projection.weeks.flatMap((w) => w.days)
        .filter((day) => Number(day.dateISO.slice(5, 7)) === month + 1);
      expect(days.reduce((sum, day) => sum + day.essentials.depositCents, 0)).toBe(10003 * paydays.length);
      for (const day of days) {
        expect(day.contributions[0]).toEqual(day.isPayday
          ? { autopayCents: 20001, essentialsCents: 10003 }
          : { autopayCents: 0, essentialsCents: 0 });
      }
    }
  });

  it('deposits the transfer only on remaining paydays in a partial starting month', () => {
    const data = budget({ people: [paidPerson('A', 2026, 100000)] });
    const projection = computeProjection(data, new Date(2026, 9, 15), 3, 'suggested', [transfer('A', 20001)]);
    expect(projection.weeks.reduce((sum, w) => sum + w.autopay.depositCents, 0)).toBe(40002);
  });

  it('keeps every contributor in daily and weekly projection data and excludes one-time income from their split', () => {
    const data = {
      ...autopayBudget(),
      people: autopayBudget().people.map((p) => ({ ...p, payPeriods: paidPerson(p.name, 2026, 100000).payPeriods })),
      oneOffs: [{
        id: 'bonus', kind: 'income' as const, name: 'Bonus', amountCents: 123,
        dateISO: '2026-10-07', account: 'autopay' as const, personId: null, note: '',
      }],
    };
    const transfers = [transfer('A', 5000), transfer('B', 6000), transfer('C', 7000)];
    const projection = computeProjection(data, new Date(2026, 9, 1), 5, 'suggested', transfers);
    expect(projection.people.map((p) => p.name)).toEqual(['A', 'B', 'C']);
    const bonusWeek = projection.weeks.find((week) => week.days.some((day) => day.dateISO === '2026-10-07'));
    expect(bonusWeek).toBeDefined();
    expect(bonusWeek?.contributions).toHaveLength(3);
    expect(bonusWeek?.contributions[0].autopayCents).toBe(5000);
    expect(bonusWeek?.autopay.depositCents).toBe(
      (bonusWeek?.contributions.reduce((sum, p) => sum + p.autopayCents, 0) ?? 0) + 123,
    );
    for (const week of projection.weeks) {
      expect(week.contributions).toHaveLength(3);
      week.contributions.forEach((contribution, i) => {
        expect(contribution.autopayCents).toBe(
          week.days.reduce((sum, day) => sum + day.contributions[i].autopayCents, 0),
        );
      });
    }
  });
});