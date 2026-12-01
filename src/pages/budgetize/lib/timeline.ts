import type { BudgetData } from '../types';
import type { ProjectionDay, ProjectionOutflow } from './projection';

export type TimelineAccountKey = 'shared' | 'autopay' | `personal:${string}`;

export function accountBalance(day: ProjectionDay, data: BudgetData, key: TimelineAccountKey) {
  if (key === 'shared') return day.essentials;
  if (key === 'autopay') return day.autopay;
  const index = data.people.findIndex((person) => person.id === key.slice('personal:'.length));
  return index < 0 ? null : day.personal[index];
}

export function entriesForAccount(
  day: ProjectionDay,
  key: TimelineAccountKey,
): ProjectionOutflow[] {
  return [...day.outflows, ...day.inflows].filter((entry) => {
    if (key === 'shared') return entry.source === 'shared';
    if (key === 'autopay') return entry.source === 'autopay';
    return entry.source === 'personal' && entry.personId === key.slice('personal:'.length);
  });
}
