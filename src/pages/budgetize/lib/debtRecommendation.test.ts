import { describe, expect, it } from 'vitest';
import type { BudgetData } from '../types';
import { budget, debt, paidPerson, payPeriod } from '../testFixtures';
import { computeFixedPlan, recommendedVariant } from './plan';
import { computeDebtPayoffRecommendation } from './debtRecommendation';

const start = new Date(2026, 0, 1);

function makeBudget(): BudgetData {
  return budget({
    people: [paidPerson('Alex', 2026, 100_00)],
    debts: [
      debt({
        name: 'High APR',
        balanceCents: 20_000,
        minPaymentCents: 1_000,
        interestRateBps: 2_500,
      }),
      debt({
        name: 'Lower APR',
        balanceCents: 50_000,
        minPaymentCents: 500,
        interestRateBps: 1_200,
      }),
    ],
  });
}

function recommend(data: BudgetData, from = start) {
  const plan = computeFixedPlan(data, from, 'minimum');
  return computeDebtPayoffRecommendation(data, from, plan, recommendedVariant(data, plan).transfers, 'minimum');
}

describe('computeDebtPayoffRecommendation', () => {
  it('applies unlocked personal remainder to highest APR first and caps at balances', () => {
    const recommendation = recommend(makeBudget());

    expect(recommendation.status).toBe('ready');
    // $4 auto-pay transfer leaves $96 a paycheck; January's four paydays less the $15 top-up for the Jan 1 payments.
    expect(recommendation.monthlyAvailableCents).toBe(4 * 96_00 - 15_00);
    expect(recommendation.allocations.map(({ debtName }) => debtName)).toEqual([
      'High APR',
      'Lower APR',
    ]);
    expect(recommendation.allocations[0].monthlyExtraCents).toBe(19_000);
    expect(recommendation.allocations[1].monthlyExtraCents).toBe(17_900);
  });

  it('excludes people with a locked contribution from the surplus', () => {
    const data = makeBudget();
    data.people.push(
      paidPerson('Locked', 2026, 500_00, {
        autopayLockedPerPaycheckCents: 0,
      }),
    );
    const recommendation = recommend(data);

    expect(recommendation.monthlyAvailableCents).toBeLessThan(400_00);
    expect(recommendation.allocations[0].debtName).toBe('High APR');
  });

  it('deducts personal one-off expenses from the available amount', () => {
    const data = makeBudget();
    data.oneOffs = [
      {
        id: 'repair',
        kind: 'expense',
        name: 'Repair',
        amountCents: 2_000,
        dateISO: '2026-01-15',
        account: 'personal',
        personId: 'Alex',
        note: '',
      },
    ];

    expect(recommend(data).monthlyAvailableCents).toBe(4 * 96_00 - 15_00 - 2_000);
  });

  it('does not rank an outstanding debt when any interest rate is missing', () => {
    const data = makeBudget();
    data.debts[1].interestRateBps = null;
    const recommendation = recommend(data);

    expect(recommendation.status).toBe('missing-rates');
    expect(recommendation.allocations).toEqual([]);
  });

  it('does not estimate a full monthly amount from a partial start month alone', () => {
    const data = makeBudget();
    data.people[0].payPeriods = [payPeriod({ anchorISO: '2026-01-07', endISO: '2026-01-31', perPaycheckCents: 100_00 })];

    expect(recommend(data, new Date(2026, 0, 15)).status).toBe('no-income-forecast');
  });
});