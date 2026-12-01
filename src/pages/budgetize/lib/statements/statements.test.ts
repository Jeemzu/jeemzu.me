import { describe, expect, it } from 'vitest';
import type { SeriesLabel } from '../../../../utils/budgetAgentApi';
import { applyProposal } from '../proposal';
import { emptyBudget, type BudgetData } from '../../types';
import { merchantKey } from './merchant';
import { dedupeTransactions, parseCents, parseStatementLines, parseStatementRows, type StatementTransaction } from './parse';
import { redactStatementText } from './redact';
import { linkSetup, replaySetup } from './replay';
import { detectSeries, toSummary } from './series';
import { buildReviewItems, buildSetupProposal, findConflicts, type ReviewChoices } from './setup';

let next = 0;
function tx(dateISO: string, description: string, amountCents: number, source = 'a.csv'): StatementTransaction {
  return { id: `x${next++}`, dateISO, description, amountCents, source };
}

function label(seriesId: string, overrides: Partial<SeriesLabel>): SeriesLabel {
  return {
    seriesId,
    kind: 'bill',
    label: 'Item',
    category: null,
    personId: null,
    employer: null,
    matchBillId: null,
    matchPayPeriodId: null,
    lifeEventId: null,
    note: '',
    ...overrides,
  };
}

function budgetWithPerson(): BudgetData {
  return {
    ...emptyBudget(),
    people: [{ id: 'p1', name: 'Sam', payPeriods: [], personalBalanceCents: 0 }],
  };
}

describe('statement parsing', () => {
  it('converts amounts to cents without floating point', () => {
    expect(parseCents('$1,234.56')).toBe(123456);
    expect(parseCents('(12.5)')).toBe(-1250);
    expect(parseCents('19.99-')).toBe(-1999);
    expect(parseCents('40.00 CR')).toBe(4000);
    expect(parseCents('0.1')).toBe(10);
    expect(parseCents('abc')).toBeNull();
  });

  it('finds the header below preamble rows and reads debit/credit columns', () => {
    const result = parseStatementRows(
      [
        ['Account ending 1234'],
        ['Posted Date', 'Payee', 'Debit', 'Credit'],
        ['01/05/2025', 'NETFLIX.COM', '15.49', ''],
        ['1/15/25', 'ACME PAYROLL', '', '2,000.00'],
        ['bad date', 'X', '1.00', ''],
      ],
      'a.csv',
    );
    expect(result).toMatchObject({ ok: true, skipped: 1 });
    if (!result.ok) return;
    expect(result.transactions.map((t) => [t.dateISO, t.amountCents])).toEqual([
      ['2025-01-05', -1549],
      ['2025-01-15', 200000],
    ]);
  });

  it('reads PDF lines using section headings and rolls December back a year', () => {
    const result = parseStatementLines(
      ['Deposits and additions', '12/30 ACME PAYROLL 2,000.00', 'Withdrawals', '01/03 CITY WATER 45.10 1,954.90'],
      'jan.pdf',
      2025,
      1,
    );
    expect(result.ok && result.transactions.map((t) => [t.dateISO, t.amountCents])).toEqual([
      ['2024-12-30', 200000],
      ['2025-01-03', -4510],
    ]);
  });

  it('drops rows repeated across files but keeps identical charges within one file', () => {
    const rows = [
      tx('2025-01-01', 'Coffee', -500, 'a.csv'),
      tx('2025-01-01', 'Coffee', -500, 'a.csv'),
      tx('2025-01-01', 'Coffee', -500, 'b.csv'),
    ];
    expect(dedupeTransactions(rows)).toHaveLength(2);
  });
});

describe('redaction and merchants', () => {
  it('strips account numbers, masked cards, emails and phone numbers', () => {
    const text = redactStatementText('ACH DEBIT ACCT 123456789 card XXXX1234 bob@mail.com 555-123-4567 REF A1B2C3D4E5');
    expect(text).not.toMatch(/\d{3,}|@|A1B2/);
  });

  it('groups the same merchant across processor noise', () => {
    expect(merchantKey('POS PURCHASE NETFLIX.COM 866-579-7172 CA')).toBe(merchantKey('NETFLIX.COM #1234'));
    expect(merchantKey('SQ *BLUE BOTTLE 01/02')).toBe('blue bottle');
  });
});

describe('series detection', () => {
  it('computes cadence, amount changes and status from the last statement date', () => {
    const rows = [
      tx('2025-01-05', 'NETFLIX', -1549),
      tx('2025-02-05', 'NETFLIX', -1549),
      tx('2025-03-05', 'NETFLIX', -1799),
      tx('2025-04-05', 'NETFLIX', -1799),
      tx('2025-01-10', 'GYM CLUB', -3000),
      tx('2025-02-10', 'GYM CLUB', -3000),
      tx('2025-03-10', 'GYM CLUB', -3000),
      tx('2025-04-20', 'ONE OFF STORE', -9999),
    ];
    const series = detectSeries(rows);
    const netflix = series.find((s) => s.key === 'netflix')!;
    expect(netflix).toMatchObject({ cadence: 'monthly', typicalCents: 1799, status: 'active', count: 4 });
    expect(netflix.amountChanges).toEqual([{ fromISO: '2025-03-05', cents: 1799 }]);
    // Gym stopped in March; April 20 is the last statement date, not today.
    expect(series.find((s) => s.key === 'gym club')!.status).toBe('active');
    expect(detectSeries(rows, '2025-06-01').find((s) => s.key === 'gym club')!.status).toBe('ended');
    expect(series.some((s) => s.key === 'one off store')).toBe(false);
  });

  it('tells semimonthly pay from biweekly pay', () => {
    const semi = ['01-01', '01-15', '02-01', '02-15', '03-01', '03-15'].map((d) => tx(`2025-${d}`, 'ACME PAYROLL', 200000));
    const bi = ['01-03', '01-17', '01-31', '02-14', '02-28', '03-14'].map((d) => tx(`2025-${d}`, 'ACME PAYROLL', 200000));
    expect(detectSeries(semi)[0]).toMatchObject({ cadence: 'semimonthly', daysOfMonth: [1, 15] });
    expect(detectSeries(bi)[0].cadence).toBe('biweekly');
  });

  it('summaries carry no raw descriptions', () => {
    const series = detectSeries([tx('2025-01-01', 'ZELLE 98765432 TO', -100), tx('2025-02-01', 'ZELLE 98765432 TO', -100)]);
    expect(JSON.stringify(toSummary(series[0]))).not.toMatch(/9876|transactions/);
  });
});

describe('setup review', () => {
  const months = ['01', '02', '03', '04', '05', '06'];
  const oldNet = months.slice(0, 3).map((m) => tx(`2025-${m}-03`, 'OLDNET CABLE', -6000));
  const newNet = months.slice(3).map((m) => tx(`2025-${m}-08`, 'FIBER NET', -7000));

  it('marks a stopped bill replaced and ends it the day before its successor; never adds it', () => {
    const budget: BudgetData = {
      ...budgetWithPerson(),
      bills: [
        { id: 'b1', name: 'Old internet', category: 'internet', amountCents: 6000, dueDay: 3, paidFrom: 'shared', frequency: 'monthly', anchorISO: null, startISO: null, endISO: null },
      ],
    };
    const series = detectSeries([...oldNet, ...newNet]);
    const oldId = series.find((s) => s.key === 'oldnet cable')!.id;
    const newId = series.find((s) => s.key === 'fiber net')!.id;
    const items = buildReviewItems(series, [
      label(oldId, { label: 'Old internet', category: 'internet', matchBillId: 'b1' }),
      label(newId, { label: 'Fiber', category: 'internet' }),
    ]);
    expect(items.find((i) => i.series.id === oldId)).toMatchObject({ status: 'replaced', replacedBy: newId });
    const choices: ReviewChoices = { [oldId]: { confirmed: true, keepBoth: false }, [newId]: { confirmed: true, keepBoth: false } };
    expect(findConflicts(items, choices, budget, '2025-06-08')).toEqual([]);
    const { proposal } = buildSetupProposal(items, choices, budget, '2025-06-08');
    expect(proposal!.ops.map((op) => [op.op, op.endISO ?? op.startISO])).toEqual([
      ['update_bill', '2025-03-03'],
      ['add_bill', '2025-04-08'],
    ]);
  });

  it('flags two active bills in one category until the user keeps both', () => {
    const budget = budgetWithPerson();
    const a = months.map((m) => tx(`2025-${m}-03`, 'NETFLIX', -1549));
    const b = months.map((m) => tx(`2025-${m}-09`, 'HULU', -999));
    const series = detectSeries([...a, ...b]);
    const items = buildReviewItems(series, series.map((s) => label(s.id, { kind: 'subscription', label: s.merchant, category: 'streaming' })));
    const choices: ReviewChoices = Object.fromEntries(series.map((s) => [s.id, { confirmed: true, keepBoth: false }]));
    expect(findConflicts(items, choices, budget, '2025-06-09')).toHaveLength(1);
    for (const s of series) choices[s.id].keepBoth = true;
    expect(findConflicts(items, choices, budget, '2025-06-09')).toEqual([]);
    expect(buildSetupProposal(items, choices, budget, '2025-06-09').proposal!.ops.every((op) => op.confirmedConcurrent)).toBe(true);
  });

  it('blocks two active paychecks for one person', () => {
    const a = ['01-03', '01-17', '01-31', '02-14'].map((d) => tx(`2025-${d}`, 'ACME PAYROLL', 200000));
    const b = ['01-05', '01-19', '02-02', '02-16'].map((d) => tx(`2025-${d}`, 'GLOBEX PAY', 150000));
    const series = detectSeries([...a, ...b]);
    const items = buildReviewItems(series, series.map((s) => label(s.id, { kind: 'income', personId: 'p1', label: s.merchant })));
    const choices: ReviewChoices = Object.fromEntries(series.map((s) => [s.id, { confirmed: true, keepBoth: true }]));
    expect(findConflicts(items, choices, budgetWithPerson(), '2025-02-16')).toMatchObject([{ kind: 'income', confirmable: false }]);
  });

  it('ends the old pay period before a raise and replays cleanly', () => {
    const budget: BudgetData = {
      ...budgetWithPerson(),
      people: [
        {
          id: 'p1',
          name: 'Sam',
          personalBalanceCents: 0,
          payPeriods: [{ id: 'pp1', label: 'Acme', cadence: 'semimonthly', anchorISO: '2023-01-01', endISO: null, payDays: [1, 15], perPaycheckCents: 200000 }],
        },
      ],
    };
    const pay = ['01-01', '01-15', '02-01', '02-15', '03-01', '03-15'].map((d, i) =>
      tx(`2024-${d}`, 'ACME PAYROLL', i < 4 ? 200000 : 220000),
    );
    const series = detectSeries(pay);
    const items = buildReviewItems(series, [label(series[0].id, { kind: 'income', personId: 'p1', employer: 'Acme', label: 'Acme pay' })]);
    const choices: ReviewChoices = { [series[0].id]: { confirmed: true, keepBoth: false } };
    const { proposal } = buildSetupProposal(items, choices, budget, '2024-03-15');
    expect(proposal!.ops).toMatchObject([
      { op: 'end_pay_period', periodId: 'pp1', endISO: '2024-02-29' },
      { op: 'add_pay_period', anchorISO: '2024-03-01', payDays: [1, 15], perPaycheckCents: 220000 },
    ]);
    const after = applyProposal(budget, proposal!.ops);
    const replay = replaySetup(after, linkSetup(items, choices, budget, after), series, '2024-03-15');
    expect(replay.passed).toBe(true);
    expect(replay.driftCents).toBe(0);
  });

  it('replay fails when the proposed amount misses recent statements', () => {
    const budget: BudgetData = {
      ...budgetWithPerson(),
      bills: [{ id: 'b1', name: 'Rent', category: 'rent', amountCents: 100000, dueDay: 1, paidFrom: 'shared', frequency: 'monthly', anchorISO: null, startISO: null, endISO: null }],
    };
    const rent = months.map((m) => tx(`2025-${m}-01`, 'LANDLORD LLC', -150000));
    const series = detectSeries(rent);
    const items = buildReviewItems(series, [label(series[0].id, { label: 'Rent', category: 'rent', matchBillId: 'b1' })]);
    const choices: ReviewChoices = { [series[0].id]: { confirmed: true, keepBoth: false } };
    const links = linkSetup(items, choices, budget, budget);
    const unchanged = replaySetup(budget, links, series, '2025-06-01');
    expect(unchanged.passed).toBe(false);
    expect(unchanged.driftCents).toBeGreaterThan(0);
    const after = applyProposal(budget, buildSetupProposal(items, choices, budget, '2025-06-01').proposal!.ops);
    expect(replaySetup(after, links, series, '2025-06-01').passed).toBe(true);
  });
});
