import { describe, expect, it } from 'vitest';
import { payPeriod, person } from '../testFixtures';
import {
  incomeKnownOn,
  mergePayPeriods,
  monthIncome,
  paycheckOn,
  periodsFromMonthlySchedule,
  setMonthPay,
} from './paySchedule';

const d = (iso: string) => {
  const [y, m, day] = iso.split('-').map(Number);
  return new Date(y, m - 1, day);
};

describe('pay cadences', () => {
  it('pays biweekly from the anchor', () => {
    const alex = person({ name: 'Alex', payPeriods: [payPeriod({ cadence: 'biweekly', anchorISO: '2026-01-09', perPaycheckCents: 100 })] });
    expect(paycheckOn(alex, d('2026-01-09'))).toBe(100);
    expect(paycheckOn(alex, d('2026-01-16'))).toBeNull();
    expect(paycheckOn(alex, d('2026-01-23'))).toBe(100);
  });

  it('moves semimonthly weekend paydays to Friday and clamps month end', () => {
    const alex = person({ name: 'Alex', payPeriods: [payPeriod({ cadence: 'semimonthly', anchorISO: '2026-01-01', payDays: [15, 31], perPaycheckCents: 100 })] });
    expect(monthIncome(alex, { year: 2026, month: 1 }).paydays).toEqual([
      { day: 13, cents: 100 },
      { day: 27, cents: 100 },
    ]);
  });

  it('pulls a weekend first-of-month payday back into the prior month', () => {
    const alex = person({ name: 'Alex', payPeriods: [payPeriod({ cadence: 'monthly', anchorISO: '2026-01-01', payDays: [1], perPaycheckCents: 100 })] });
    // Mar 1 2026 is a Sunday.
    expect(paycheckOn(alex, d('2026-02-27'))).toBe(100);
    expect(paycheckOn(alex, d('2026-03-01'))).toBeNull();
  });

  it('lets a new job supersede an open-ended old one without double pay', () => {
    const alex = person({
      name: 'Alex',
      payPeriods: [
        payPeriod({ anchorISO: '2026-01-07', perPaycheckCents: 100 }),
        payPeriod({ anchorISO: '2026-03-06', perPaycheckCents: 150 }),
      ],
    });
    expect(paycheckOn(alex, d('2026-03-04'))).toBe(100);
    expect(paycheckOn(alex, d('2026-03-11'))).toBeNull();
    expect(paycheckOn(alex, d('2026-03-13'))).toBe(150);
  });

  it('treats dates before any period as unknown', () => {
    const alex = person({ name: 'Alex', payPeriods: [payPeriod({ anchorISO: '2026-01-07', perPaycheckCents: 100 })] });
    expect(incomeKnownOn(alex, d('2026-01-06'))).toBe(false);
    expect(incomeKnownOn(alex, d('2026-01-07'))).toBe(true);
  });
});

describe('periodsFromMonthlySchedule', () => {
  it('turns runs of equal monthly pay into weekly Wednesday periods and keeps gaps unknown', () => {
    const periods = periodsFromMonthlySchedule([
      { year: 2026, month: 0, paycheckCount: 4, perPaycheckCents: 100 },
      { year: 2026, month: 1, paycheckCount: 4, perPaycheckCents: 100 },
      { year: 2026, month: 2, paycheckCount: 4, perPaycheckCents: 120 },
      { year: 2026, month: 4, paycheckCount: 4, perPaycheckCents: 120 },
    ]);
    expect(periods.map((p) => [p.anchorISO, p.endISO, p.perPaycheckCents])).toEqual([
      ['2026-01-07', '2026-02-28', 100],
      ['2026-03-04', '2026-03-31', 120],
      ['2026-05-06', '2026-05-31', 120],
    ]);
  });
});

describe('setMonthPay', () => {
  it('changes one month and resumes the old pay after it', () => {
    const periods = setMonthPay([payPeriod({ anchorISO: '2026-01-07', perPaycheckCents: 100 })], { year: 2026, month: 2 }, 130);
    expect(periods.map((p) => [p.anchorISO, p.endISO, p.perPaycheckCents])).toEqual([
      ['2026-01-07', '2026-02-28', 100],
      ['2026-03-04', '2026-03-31', 130],
      ['2026-04-01', null, 100],
    ]);
    expect(monthIncome(person({ name: 'Alex', payPeriods: periods }), { year: 2026, month: 2 }).grossCents).toBe(520);
  });
});

describe('mergePayPeriods', () => {
  it('ends an open period the day before a new one starts', () => {
    const merged = mergePayPeriods(
      [payPeriod({ anchorISO: '2026-01-07', perPaycheckCents: 100 })],
      [payPeriod({ anchorISO: '2026-03-06', perPaycheckCents: 150 })],
    );
    expect(merged.map((p) => [p.anchorISO, p.endISO, p.perPaycheckCents])).toEqual([
      ['2026-01-07', '2026-03-05', 100],
      ['2026-03-06', null, 150],
    ]);
  });

  it('resumes the existing cadence after a bounded incoming period', () => {
    const merged = mergePayPeriods(
      [payPeriod({ anchorISO: '2026-01-07', perPaycheckCents: 100 })],
      [payPeriod({ anchorISO: '2026-03-06', endISO: '2026-03-31', perPaycheckCents: 150 })],
    );
    expect(merged.map((p) => [p.anchorISO, p.endISO])).toEqual([
      ['2026-01-07', '2026-03-05'],
      ['2026-03-06', '2026-03-31'],
      ['2026-04-01', null],
    ]);
  });
});
