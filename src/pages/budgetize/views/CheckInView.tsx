import { useMemo, useState, type FormEvent } from "react";
import type { BudgetData, MonthlyCheckIn } from "../types";
import type { PlanStatus } from "../lib/planStatus";
import { centsToInput, formatMoney, parseMoney } from "../lib/money";
import { formatISODay } from "../lib/dates";

interface Props {
  data: BudgetData;
  status: PlanStatus;
  todayISO: string;
  isAuthenticated: boolean;
  onRecord: (checkIn: MonthlyCheckIn) => Promise<string | null>;
  onAlerts: (enabled: boolean) => void;
}

export function CheckInView({ data, status, todayISO, isAuthenticated, onRecord, onAlerts }: Props) {
  const [values, setValues] = useState<Record<string, string>>(() => ({
    essentials: centsToInput(data.essentialsBalanceCents),
    autopay: centsToInput(data.autopayBalanceCents),
    ...Object.fromEntries(data.people.map((person) => [person.id, centsToInput(person.personalBalanceCents)])),
  }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const forecast = status.days.find((day) => day.dateISO === todayISO);
  const alreadyChecked = (data.checkIns ?? []).some((entry) => entry.checkedISO === todayISO);
  const latest = (data.checkIns ?? []).at(-1);
  const drift = useMemo(() => latest?.driftCents ?? null, [latest]);
  const read = (key: string) => parseMoney(values[key]);

  const record = async (event: FormEvent) => {
    event.preventDefault();
    if (!forecast) return;
    const essentials = read("essentials");
    const autopay = read("autopay");
    const people = data.people.map((person, index) => ({
      personId: person.id,
      personName: person.name,
      actualBalanceCents: read(person.id),
      forecastBalanceCents: forecast.personal[index].endBalanceCents,
    }));
    if (essentials === null || autopay === null || people.some((person) => person.actualBalanceCents === null)) return;
    const checkIn: MonthlyCheckIn = {
      id: crypto.randomUUID(),
      checkedISO: todayISO,
      essentialsBalanceCents: essentials,
      autopayBalanceCents: autopay,
      forecastEssentialsBalanceCents: forecast.essentials.endBalanceCents,
      forecastAutopayBalanceCents: forecast.autopay.endBalanceCents,
      people: people.map((person) => ({ ...person, actualBalanceCents: person.actualBalanceCents! })),
      driftCents:
        Math.abs(essentials - forecast.essentials.endBalanceCents) +
        Math.abs(autopay - forecast.autopay.endBalanceCents) +
        people.reduce((sum, person) => sum + Math.abs(person.actualBalanceCents! - person.forecastBalanceCents), 0),
    };
    setBusy(true);
    setError(null);
    try {
      setError(await onRecord(checkIn));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="check-in-view">
      <section className="card">
        <h2>Monthly check-in</h2>
        <p className="muted">{formatISODay(todayISO)}</p>
        {drift !== null && latest && (
          <p>
            Last check-in: {formatISODay(latest.checkedISO)} · {formatMoney(drift)} difference
          </p>
        )}
        {!forecast ? (
          <p className="muted">Today's forecast is unavailable. Check the plan start date.</p>
        ) : alreadyChecked ? (
          <p className="muted">Today's check-in is saved.</p>
        ) : (
          <form onSubmit={record}>
            <div className="check-in-balances">
              <label>
                Essentials
                <input
                  type="number"
                  step="0.01"
                  value={values.essentials ?? ""}
                  onChange={(event) => setValues((current) => ({ ...current, essentials: event.target.value }))}
                />
              </label>
              <label>
                Auto-pay
                <input
                  type="number"
                  step="0.01"
                  value={values.autopay ?? ""}
                  onChange={(event) => setValues((current) => ({ ...current, autopay: event.target.value }))}
                />
              </label>
              {data.people.map((person) => (
                <label key={person.id}>
                  {person.name}
                  <input
                    type="number"
                    step="0.01"
                    value={values[person.id] ?? ""}
                    onChange={(event) => setValues((current) => ({ ...current, [person.id]: event.target.value }))}
                  />
                </label>
              ))}
            </div>
            <button
              type="submit"
              className="btn primary"
              disabled={busy || read("essentials") === null || read("autopay") === null ||
                data.people.some((person) => read(person.id) === null)}
            >
              {busy ? "Checking…" : "Record check-in"}
            </button>
            {error && <p className="field-error" role="alert">{error}</p>}
          </form>
        )}
      </section>

      <section className="card">
        <h3>Email alerts</h3>
        <label className="check-in-alert-toggle">
          <input
            type="checkbox"
            checked={data.actionAlertsEnabled ?? false}
            disabled={!isAuthenticated}
            onChange={(event) => onAlerts(event.target.checked)}
          />
          Email me when action is needed
        </label>
        {!isAuthenticated && <p className="muted">Sign in to enable email alerts.</p>}
        {isAuthenticated && <p className="muted">Requires a verified account email.</p>}
      </section>

      {(data.checkIns ?? []).length > 0 && (
        <section className="card">
          <h3>History</h3>
          <ul className="check-in-history">
            {[...(data.checkIns ?? [])].reverse().slice(0, 12).map((entry) => (
              <li key={entry.id}>
                <span>{formatISODay(entry.checkedISO)}</span>
                <span>{formatMoney(entry.driftCents)} difference</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
