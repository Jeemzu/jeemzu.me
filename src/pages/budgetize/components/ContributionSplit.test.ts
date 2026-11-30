import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { FixedPlanCard } from './FixedPlanCard';
import { ProjectionView } from './ProjectionView';
import { PeopleEditor } from './PeopleEditor';
import { createAllocator } from '../lib/allocation';
import { computePlanStatus } from '../lib/planStatus';
import { bill, budget, paidPerson } from '../testFixtures';

const start = new Date(2026, 9, 1);
const data = budget({
  people: [
    paidPerson('Alex', 2026, 100000, {
      autopayLockedPerPaycheckCents: 5001, essentialsLockedPerPaycheckCents: 2503,
    }),
    paidPerson('Blair', 2026, 200000),
  ],
  bills: [
    bill({ name: 'Auto', amountCents: 100000, dueDay: 29, paidFrom: 'autopay' }),
    bill({ name: 'Shared', amountCents: 75000, dueDay: 29, paidFrom: 'shared' }),
  ],
});

describe('contribution split presentation', () => {
  it('shows every person with locked amounts kept in the fixed plan', () => {
    const status = computePlanStatus(data, start);
    const html = renderToStaticMarkup(createElement(FixedPlanCard, {
      data, start, status, onSettings: vi.fn(), onConfirm: vi.fn(),
    }));
    expect(html).toContain('Alex');
    expect(html).toContain('Blair');
    expect(html).toContain('$50.01');
    expect(html).toContain('$25.03');
    expect(status.transfers[0]).toEqual({
      personId: 'Alex', essentialsPerPaycheckCents: 2503, autopayPerPaycheckCents: 5001,
    });
  });

  it('shows all contributors for both accounts in the projection', () => {
    const html = renderToStaticMarkup(createElement(ProjectionView, {
      data, start, weekCount: 5, strategy: 'suggested',
      onSetEssentialsBalance: vi.fn(), onSetAutopayBalance: vi.fn(),
    }));
    expect(html.match(/Alex \(locked\)/g)?.length).toBeGreaterThanOrEqual(2);
    expect(html.match(/Blair/g)?.length).toBeGreaterThanOrEqual(2);
    expect(html).toContain('$50.01');
    expect(html).toContain('$25.03');
    expect(html).toContain('excludes one-time income');
  });

  it('labels editable held amounts explicitly as per-paycheck contributions', () => {
    const html = renderToStaticMarkup(createElement(PeopleEditor, {
      data, allocationFor: createAllocator(data),
      onAdd: vi.fn(), onUpdate: vi.fn(), onRemove: vi.fn(),
    }));
    expect(html).toContain('Auto-pay per-paycheck lock');
    expect(html).toContain('Essentials per-paycheck lock');
    expect(html).toContain('Alex locked per-paycheck Auto-pay contribution');
    expect(html).toContain('value="50.01"');
    expect(html).not.toContain('monthly lock');
  });
});