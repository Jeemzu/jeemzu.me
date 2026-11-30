import { parseISODate } from './recurrence';

const fullDayFmt = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

/** "Jan 5, 2027" for a yyyy-mm-dd date; `fallback` (the input by default) when missing or malformed. */
export function formatISODay(iso: string | null, fallback: string = iso ?? '—'): string {
  const date = iso ? parseISODate(iso) : null;
  return date ? fullDayFmt.format(date) : fallback;
}
