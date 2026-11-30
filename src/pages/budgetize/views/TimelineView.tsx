import { useMemo, useState } from "react";
import type { BudgetData } from "../types";
import type { PlanStatus } from "../lib/planStatus";
import type { ProjectionOutflow } from "../lib/projection";
import { formatISODay } from "../lib/dates";
import { formatMoney } from "../lib/money";
import { accountBalance, entriesForAccount, type TimelineAccountKey } from "../lib/timeline";

type ScenarioSeed = { kind: "bill" | "debt"; id: string; amountCents: number };

interface Props {
  data: BudgetData;
  status: PlanStatus;
  onScenario: (seed: ScenarioSeed) => void;
  onDetails: (entry: ProjectionOutflow) => void;
}

export function TimelineView({ data, status, onScenario, onDetails }: Props) {
  const [account, setAccount] = useState<TimelineAccountKey>("shared");
  const [rangeDays, setRangeDays] = useState(60);
  const [selectedISO, setSelectedISO] = useState(status.days[0]?.dateISO ?? "");
  const [selectedEvent, setSelectedEvent] = useState<ProjectionOutflow | null>(null);
  const visibleDays = status.days.slice(0, rangeDays);
  const selectedDay = visibleDays.find((day) => day.dateISO === selectedISO) ?? visibleDays[0];
  const events = useMemo(() => selectedDay ? entriesForAccount(selectedDay, account) : [], [selectedDay, account]);
  const selectedAccount = selectedDay ? accountBalance(selectedDay, data, account) : null;

  return (
    <div className="timeline-view">
      <section className="card">
        <div className="view-heading">
          <h2>Daily timeline</h2>
          <label>
            Account
            <select value={account} onChange={(event) => {
              setAccount(event.target.value as TimelineAccountKey);
              setSelectedEvent(null);
            }}>
              <option value="shared">Essentials</option>
              <option value="autopay">Auto-pay</option>
              {data.people.map((person) => (
                <option key={person.id} value={`personal:${person.id}`}>{person.name}</option>
              ))}
            </select>
          </label>
          <label>
            Range
            <select value={rangeDays} onChange={(event) => {
              const nextRange = Number(event.target.value);
              setRangeDays(nextRange);
              if (!status.days.slice(0, nextRange).some((day) => day.dateISO === selectedISO)) {
                setSelectedISO(status.days[0]?.dateISO ?? "");
                setSelectedEvent(null);
              }
            }}>
              <option value={30}>30 days</option>
              <option value={60}>60 days</option>
              <option value={90}>90 days</option>
              <option value={status.days.length}>12 months</option>
            </select>
          </label>
        </div>
        <div className="timeline-table-wrap">
          <table className="report-table timeline-table">
            <thead>
              <tr><th>Date</th><th>Deposits</th><th>Outflows</th><th>End balance</th></tr>
            </thead>
            <tbody>
              {visibleDays.map((day) => {
                const lane = accountBalance(day, data, account);
                return lane && (
                  <tr
                    key={day.dateISO}
                    className={`${lane.endBalanceCents < 0 ? "negative" : ""}${day.dateISO === selectedISO ? " selected" : ""}`}
                  >
                    <td>
                      <button type="button" className="timeline-day" aria-current={day.dateISO === selectedISO ? "date" : undefined}
                        onClick={() => { setSelectedISO(day.dateISO); setSelectedEvent(null); }}>
                        {formatISODay(day.dateISO)}
                      </button>
                    </td>
                    <td>{formatMoney(lane.depositCents)}</td>
                    <td>{formatMoney(lane.outflowCents)}</td>
                    <td>{formatMoney(lane.endBalanceCents)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {selectedDay && selectedAccount && (
        <section className="card timeline-detail">
          <h3>{formatISODay(selectedDay.dateISO)} · {formatMoney(selectedAccount.endBalanceCents)}</h3>
          {events.length === 0 ? (
            <p className="muted">No transactions.</p>
          ) : (
            <ul className="timeline-events">
              {events.map((entry, index) => (
                <li key={`${entry.kind}:${entry.targetId ?? index}`}>
                  <button type="button" className="timeline-event" onClick={() => setSelectedEvent(entry)}>
                    <span>{entry.name}</span>
                    <span>{entry.kind === "one-off" && selectedDay.inflows.includes(entry) ? "+" : "−"}{formatMoney(entry.amountCents)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {selectedEvent && (
            <div className="context-editor">
              <h4>{selectedEvent.name}</h4>
              <p>{selectedEvent.kind} · {formatISODay(selectedEvent.dateISO)} · {formatMoney(selectedEvent.amountCents)}</p>
              {selectedEvent.kind === "bill" || selectedEvent.kind === "debt" ? (
                <button
                  type="button"
                  className="btn primary"
                  onClick={() => selectedEvent.targetId && onScenario({
                    kind: selectedEvent.kind as "bill" | "debt",
                    id: selectedEvent.targetId,
                    amountCents: selectedEvent.amountCents,
                  })}
                >
                  Preview change
                </button>
              ) : (
                <button type="button" className="btn" onClick={() => onDetails(selectedEvent)}>
                  Open details
                </button>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
