import type { BudgetData, PayCadence, PayPeriod, PersonIncome } from '../types';
import { DayInput, MoneyInput } from './inputs';
import type { AllocationResolver } from '../lib/allocation';
import { addDays, DEFAULT_PAYDAY_WEEKDAY, toISODate } from '../lib/paydays';
import { CADENCE_LABELS, defaultPayDays } from '../lib/paySchedule';
import { DataTable } from './DataTable';
import { type BudgetColumn } from './tableFeatures';
import { paycheckLock } from '../lib/contributions';

interface PeriodRow {
  person: PersonIncome;
  period: PayPeriod;
}

interface Props {
  data: BudgetData;
  /** Allocations on the active transfers, used to seed a new lock. */
  allocationFor: AllocationResolver;
  onAdd: () => void;
  onUpdate: (id: string, patch: Partial<Omit<PersonIncome, 'id'>>) => void;
  onRemove: (id: string) => void;
}

const CADENCES = Object.keys(CADENCE_LABELS) as PayCadence[];

function nextWeekday(from: Date, weekday: number): Date {
  return addDays(from, (weekday - from.getDay() + 7) % 7);
}

/** A new open-ended period starting after the person's latest one, on the same cadence. */
function newPeriod(person: PersonIncome, now: Date): PayPeriod {
  const last = person.payPeriods[person.payPeriods.length - 1];
  const anchor = nextWeekday(now, DEFAULT_PAYDAY_WEEKDAY);
  return {
    id: crypto.randomUUID(),
    label: '',
    cadence: last?.cadence ?? 'weekly',
    anchorISO: toISODate(anchor),
    endISO: null,
    payDays: last?.payDays ?? [],
    perPaycheckCents: last?.perPaycheckCents ?? 0,
  };
}

export function PeopleEditor({ data, allocationFor, onAdd, onUpdate, onRemove }: Props) {
  const { people } = data;
  const now = new Date();

  const updatePeriod = (person: PersonIncome, id: string, patch: Partial<PayPeriod>) => {
    onUpdate(person.id, {
      payPeriods: person.payPeriods
        .map((period) => (period.id === id ? { ...period, ...patch } : period))
        .sort((a, b) => a.anchorISO.localeCompare(b.anchorISO)),
    });
  };

  const addPeriod = (person: PersonIncome) => {
    const period = newPeriod(person, now);
    // The pay in force today ends the day before the new pay starts.
    const payPeriods = person.payPeriods.map((p) =>
      p.anchorISO < period.anchorISO && (p.endISO === null || p.endISO >= period.anchorISO)
        ? { ...p, endISO: toISODate(addDays(new Date(`${period.anchorISO}T00:00:00`), -1)) }
        : p);
    onUpdate(person.id, { payPeriods: [...payPeriods, period] });
  };
  const lockColumns: BudgetColumn<PersonIncome>[] = (['autopay', 'shared'] as const).map((account) => {
    const label = account === 'autopay' ? 'Auto-pay' : 'Essentials';
    const field = account === 'autopay' ? 'autopayLockedPerPaycheckCents' : 'essentialsLockedPerPaycheckCents';
    return {
      id: `${account}-lock`,
      header: `${label} per-paycheck lock`,
      size: 220,
      enableSorting: false,
      cell: ({ row: { original: person } }) => {
        const cents = paycheckLock(person, account);
        return (
          <div className="contribution-lock">
            <label>
              <input
                type="checkbox"
                checked={cents !== null}
                aria-label={`Lock ${person.name}'s per-paycheck ${label} contribution`}
                onChange={(event) => {
                  const share = allocationFor({ year: now.getFullYear(), month: now.getMonth() })
                    .people.find((p) => p.personId === person.id);
                  const perPayday = account === 'autopay'
                    ? share?.autopayPerPaycheckCents
                    : share?.essentialsPerPaycheckCents;
                  onUpdate(person.id, { [field]: event.target.checked
                    ? (perPayday ?? 0)
                    : null });
                }}
              />
              {cents !== null ? 'Locked' : 'Proportional'}
            </label>
            {cents !== null && (
              <MoneyInput
                cents={cents}
                ariaLabel={`${person.name} locked per-paycheck ${label} contribution`}
                onCommit={(amount) => onUpdate(person.id, { [field]: amount })}
              />
            )}
          </div>
        );
      },
    };
  });

  const personColumns: BudgetColumn<PersonIncome>[] = [
    {
      id: 'name',
      header: 'Person',
      size: 200,
      accessorFn: (person) => person.name,
      cell: ({ row: { original: person } }) => (
        <input
          className="text-input"
          value={person.name}
          aria-label={`Name for ${person.name || 'person'}`}
          onChange={(e) => onUpdate(person.id, { name: e.target.value })}
        />
      ),
      enableHiding: false,
    },
    {
      id: 'balance',
      header: 'Current personal balance',
      size: 200,
      accessorFn: (person) => person.personalBalanceCents,
      cell: ({ row: { original: person } }) => (
        <MoneyInput
          cents={person.personalBalanceCents}
          allowNegative
          ariaLabel={`Personal balance for ${person.name}`}
          onCommit={(personalBalanceCents) => onUpdate(person.id, { personalBalanceCents })}
        />
      ),
    },
    ...lockColumns,
    {
      id: 'actions',
      header: '',
      size: 48,
      meta: { headerAriaLabel: 'Actions' },
      enableSorting: false,
      enableResizing: false,
      enableHiding: false,
      cell: ({ row: { original: person } }) => (
        <button
          type="button"
          className="btn danger ghost"
          title={`Remove ${person.name}`}
          onClick={() => onRemove(person.id)}
        >
          ✕
        </button>
      ),
    },
  ];

  const periodRows: PeriodRow[] = people.flatMap((person) =>
    person.payPeriods.map((period) => ({ person, period })));

  const periodColumns: BudgetColumn<PeriodRow>[] = [
    {
      id: 'person',
      header: 'Person',
      size: 140,
      cell: ({ row: { original: r } }) => r.person.name,
      enableHiding: false,
    },
    {
      id: 'label',
      header: 'Employer',
      size: 160,
      cell: ({ row: { original: r } }) => (
        <input
          className="text-input"
          value={r.period.label}
          aria-label={`Employer for ${r.person.name}`}
          onChange={(e) => updatePeriod(r.person, r.period.id, { label: e.target.value })}
        />
      ),
    },
    {
      id: 'cadence',
      header: 'Paid',
      size: 150,
      cell: ({ row: { original: r } }) => (
        <select
          className="select-input"
          value={r.period.cadence}
          aria-label={`Pay cadence for ${r.person.name}`}
          onChange={(e) => {
            const cadence = e.target.value as PayCadence;
            updatePeriod(r.person, r.period.id, { cadence, payDays: defaultPayDays(cadence) });
          }}
        >
          {CADENCES.map((cadence) => (
            <option key={cadence} value={cadence}>{CADENCE_LABELS[cadence]}</option>
          ))}
        </select>
      ),
    },
    {
      id: 'start',
      header: 'First payday',
      size: 160,
      meta: { headerTitle: 'Weekly and every-2-weeks pay repeats from this date' },
      cell: ({ row: { original: r } }) => (
        <input
          type="date"
          className="text-input"
          value={r.period.anchorISO}
          aria-label={`First payday for ${r.person.name}`}
          onChange={(e) => {
            if (e.target.value) updatePeriod(r.person, r.period.id, { anchorISO: e.target.value });
          }}
        />
      ),
    },
    {
      id: 'end',
      header: 'Ends',
      size: 160,
      meta: { headerTitle: 'Blank means ongoing' },
      cell: ({ row: { original: r } }) => (
        <input
          type="date"
          className="text-input"
          value={r.period.endISO ?? ''}
          aria-label={`Last day of this pay for ${r.person.name}`}
          onChange={(e) => updatePeriod(r.person, r.period.id, { endISO: e.target.value || null })}
        />
      ),
    },
    {
      id: 'payDays',
      header: 'Pay days',
      size: 140,
      meta: { headerTitle: 'Days of the month; weekend paydays move to Friday' },
      cell: ({ row: { original: r } }) =>
        r.period.payDays.length === 0 ? '—' : (
          <div className="pay-days">
            {r.period.payDays.map((day, n) => (
              <DayInput
                key={n}
                value={day}
                ariaLabel={`Pay day ${n + 1} for ${r.person.name}`}
                onCommit={(next) => updatePeriod(r.person, r.period.id, {
                  payDays: r.period.payDays.map((d, i) => (i === n ? next : d)).sort((a, b) => a - b),
                })}
              />
            ))}
          </div>
        ),
    },
    {
      id: 'gross',
      header: 'Gross per paycheck',
      size: 170,
      cell: ({ row: { original: r } }) => (
        <MoneyInput
          cents={r.period.perPaycheckCents}
          ariaLabel={`${r.person.name} gross per paycheck`}
          onCommit={(perPaycheckCents) => updatePeriod(r.person, r.period.id, { perPaycheckCents })}
        />
      ),
    },
    {
      id: 'actions',
      header: '',
      size: 48,
      meta: { headerAriaLabel: 'Actions' },
      enableResizing: false,
      enableHiding: false,
      cell: ({ row: { original: r } }) => (
        <button
          type="button"
          className="btn danger ghost"
          title="Remove this pay"
          onClick={() => onUpdate(r.person.id, {
            payPeriods: r.person.payPeriods.filter((p) => p.id !== r.period.id),
          })}
        >
          ✕
        </button>
      ),
    },
  ];

  return (
    <div className="people-editor">
      <section className="people-section">
        <div className="people-list">
          <div className="people-section-heading">
            <h4>People</h4>
            <button type="button" className="btn" onClick={onAdd}>
              + Add person
            </button>
          </div>
          <p className="muted">
            Lock either account to the same amount every paycheck. Unlocked people share the
            remaining account need in proportion to their gross income.
          </p>

          {people.length === 0 ? (
            <p className="muted">Add each person, then import the Gross Income table or enter their pay.</p>
          ) : (
            <DataTable
              tableId="people"
              data={people}
              columns={personColumns}
              getRowId={(person) => person.id}
            />
          )}
        </div>
      </section>

      {people.length > 0 && (
        <section className="people-section schedule-section">
          <div className="people-section-heading schedule-section-heading">
            <h4>Pay</h4>
            <div className="schedule-add">
              {people.map((person) => (
                <button
                  key={person.id}
                  type="button"
                  className="btn"
                  title={`New pay for ${person.name}; their current pay ends the day before`}
                  onClick={() => addPeriod(person)}
                >
                  + {person.name}
                </button>
              ))}
            </div>
          </div>

          {periodRows.length === 0 ? (
            <p className="muted">No pay entered yet.</p>
          ) : (
            <DataTable
              tableId="pay-periods"
              className="schedule-table"
              data={periodRows}
              columns={periodColumns}
              getRowId={(r) => r.period.id}
              enableSorting={false}
            />
          )}
        </section>
      )}
    </div>
  );
}