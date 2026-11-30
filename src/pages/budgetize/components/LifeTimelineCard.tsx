import { useState, type Dispatch } from 'react';
import type { BudgetData, LifeEvent, LifeEventKind } from '../types';
import type { HistoryAction } from '../state/history';
import { budgetTimeline, type LifeEventDraft } from '../../../utils/budgetAgentApi';
import { formatISODay } from '../lib/dates';

const KINDS: { value: LifeEventKind; label: string }[] = [
  { value: 'job_start', label: 'New job' },
  { value: 'job_end', label: 'Job ended' },
  { value: 'income_change', label: 'Pay change' },
  { value: 'bill_start', label: 'New bill' },
  { value: 'bill_end', label: 'Bill ended' },
  { value: 'move', label: 'Move' },
  { value: 'other', label: 'Other' },
];
const kindLabel = (kind: LifeEventKind) => KINDS.find((entry) => entry.value === kind)?.label ?? kind;

interface Props {
  data: BudgetData;
  today: string;
  dispatch: Dispatch<HistoryAction>;
}

/** Dated life changes the assistant uses to explain statement history. Saved with the budget. */
export function LifeTimelineCard({ data, today, dispatch }: Props) {
  const events = data.lifeEvents ?? [];
  const [dateISO, setDateISO] = useState(today);
  const [kind, setKind] = useState<LifeEventKind>('other');
  const [personId, setPersonId] = useState('');
  const [note, setNote] = useState('');
  const [notes, setNotes] = useState('');
  const [drafts, setDrafts] = useState<LifeEventDraft[] | null>(null);
  const [dropped, setDropped] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const personName = (id: string | null) => data.people.find((person) => person.id === id)?.name;

  const add = () => {
    if (!dateISO || !note.trim()) return;
    dispatch({
      type: 'add-life-events',
      events: [{ id: crypto.randomUUID(), dateISO, kind, note: note.trim().slice(0, 500), personId: personId || null }],
    });
    setNote('');
  };

  const read = async () => {
    setBusy(true);
    setError(null);
    const result = await budgetTimeline(notes.trim(), data, today);
    setBusy(false);
    if (result.status !== 'ok') {
      setError('message' in result ? result.message : 'Sign in as an admin to use the assistant.');
      return;
    }
    setDrafts(result.value.events);
    setDropped(result.value.dropped);
  };

  const addDrafts = () => {
    if (!drafts?.length) return;
    dispatch({ type: 'add-life-events', events: drafts.map((draft) => ({ ...draft, id: crypto.randomUUID() })) });
    setDrafts(null);
    setDropped([]);
    setNotes('');
  };

  return (
    <section className="card setup-timeline">
      <h3>Life timeline</h3>
      {events.length > 0 && (
        <ul className="setup-events">
          {events.map((event: LifeEvent) => (
            <li key={event.id}>
              <span className="setup-event-date">{formatISODay(event.dateISO)}</span>
              <span className="status-tag">{kindLabel(event.kind)}</span>
              {event.personId && <span className="muted">{personName(event.personId)}</span>}
              <span className="setup-event-note">{event.note}</span>
              <button
                type="button"
                className="btn ghost"
                aria-label={`Delete ${event.note}`}
                onClick={() => dispatch({ type: 'remove-life-event', id: event.id })}
              >
                Delete
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="setup-event-form">
        <input type="date" className="text-input" aria-label="Date" value={dateISO} onChange={(e) => setDateISO(e.target.value)} />
        <select className="select-input" aria-label="Kind" value={kind} onChange={(e) => setKind(e.target.value as LifeEventKind)}>
          {KINDS.map((entry) => (
            <option key={entry.value} value={entry.value}>
              {entry.label}
            </option>
          ))}
        </select>
        <select className="select-input" aria-label="Person" value={personId} onChange={(e) => setPersonId(e.target.value)}>
          <option value="">Household</option>
          {data.people.map((person) => (
            <option key={person.id} value={person.id}>
              {person.name}
            </option>
          ))}
        </select>
        <input
          className="text-input setup-event-note-input"
          aria-label="Note"
          placeholder="What changed"
          maxLength={500}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && add()}
        />
        <button type="button" className="btn" onClick={add} disabled={!dateISO || !note.trim()}>
          Add
        </button>
      </div>

      <details className="setup-notes">
        <summary>Read from notes</summary>
        <textarea
          className="text-input"
          rows={3}
          aria-label="Notes"
          placeholder="Started at Acme in March; moved June 1…"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
        <button type="button" className="btn" onClick={() => void read()} disabled={busy || !notes.trim()}>
          {busy ? 'Reading…' : 'Read notes'}
        </button>
        {error && <p className="report-error" role="alert">{error}</p>}
        {drafts && (
          <div className="setup-drafts">
            {drafts.length ? (
              <ul className="setup-events">
                {drafts.map((draft, i) => (
                  <li key={i}>
                    <span className="setup-event-date">{formatISODay(draft.dateISO)}</span>
                    <span className="status-tag">{kindLabel(draft.kind)}</span>
                    {draft.personId && <span className="muted">{personName(draft.personId)}</span>}
                    <span className="setup-event-note">{draft.note}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">No dated events found.</p>
            )}
            {dropped.length > 0 && <p className="muted">Skipped: {dropped.join('; ')}</p>}
            <div className="proposal-actions">
              <button type="button" className="btn primary" onClick={addDrafts} disabled={!drafts.length}>
                Add {drafts.length === 1 ? 'event' : `${drafts.length} events`}
              </button>
              <button type="button" className="btn" onClick={() => setDrafts(null)}>
                Discard
              </button>
            </div>
          </div>
        )}
      </details>
    </section>
  );
}
