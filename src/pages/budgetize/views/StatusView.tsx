import { useMemo } from "react";
import type { BudgetData } from "../types";
import type { PlanStatus } from "../lib/planStatus";
import { buildBankSetup } from "../lib/bankSetup";
import { formatISODay } from "../lib/dates";
import { formatMoney } from "../lib/money";
import { formatISODay } from "../lib/dates";
import { statusActions, type ActionTarget } from "../lib/statusView";
import { BankSetupCard } from "../components/BankSetupCard";

interface Props {
  data: BudgetData;
  start: Date;
  status: PlanStatus;
  onOpen: (target: ActionTarget) => void;
}

/** Landing view: are the bills covered, what the transfers are, and anything that needs doing. */
export function StatusView({ data, start, status, onOpen }: Props) {
  const actions = useMemo(() => statusActions(data, status), [data, status]);
  const bankSetup = useMemo(
    () => buildBankSetup(data, start, status.transfers, status.actions),
    [data, start, status],
  );

  if (data.people.length === 0) {
    return (
      <section className="card status-empty">
        <p className="muted">Add people and their pay to plan transfers.</p>
        <button type="button" className="btn primary" onClick={() => onOpen("income")}>
          Add income
        </button>
      </section>
    );
  }

  const confirmed = data.confirmedPlan !== null;
  const billAccounts = status.accounts.slice(0, 2);
  const fullyCovered = status.coveredThroughISO === status.plan.endISO;

  return (
    <div className="status-view">
      <section className={`status-headline ${status.onTrack ? "ok" : "alert"}`} aria-live="polite">
        <h2>
          {status.onTrack
            ? `On track through ${formatISODay(status.coveredThroughISO)}`
            : "Action needed"}
        </h2>
        {!status.onTrack && (
          <p className="muted">
            {fullyCovered
              ? `Bills covered through ${formatISODay(status.coveredThroughISO)}`
              : `Bills covered only through ${formatISODay(status.coveredThroughISO)}`}
          </p>
        )}
      </section>

      {actions.length > 0 && (
        <section className="card status-actions">
          <h3>To do</h3>
          <ul>
            {actions.map((action) => (
              <li key={action.key} className={action.urgent ? "urgent" : undefined}>
                <span>{action.label}</span>
                <button
                  type="button"
                  className="btn"
                  aria-label={`Open: ${action.label}`}
                  onClick={() => onOpen(action.target)}
                >
                  Open
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="card status-check-in">
        <div>
          <h3>Monthly check-in</h3>
          <p className="muted">
            {(data.checkIns ?? []).at(-1)
              ? `Last recorded ${formatISODay((data.checkIns ?? []).at(-1)!.checkedISO)}`
              : "No check-in recorded"}
          </p>
        </div>
        <button type="button" className="btn" onClick={() => onOpen("check-in")}>
          Open
        </button>
      </section>

      <div className="status-grid">
        <section className="card">
          <h3>
            Transfers per paycheck
            {!confirmed && (
              <span className="status-tag" title="Not confirmed yet">
                Recommended
              </span>
            )}
          </h3>
          <table className="report-table status-table">
            <thead>
              <tr>
                <th scope="col">Person</th>
                <th scope="col">Essentials</th>
                <th scope="col">Auto-pay</th>
              </tr>
            </thead>
            <tbody>
              {data.people.map((person, i) => (
                <tr key={person.id}>
                  <td>{person.name}</td>
                  <td>{formatMoney(status.transfers[i]?.essentialsPerPaycheckCents ?? 0)}</td>
                  <td>{formatMoney(status.transfers[i]?.autopayPerPaycheckCents ?? 0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="card">
          <h3>Lowest balance</h3>
          <ul className="status-list">
            {billAccounts.map((account) => {
              const tone = account.lowCents < 0 ? "neg" : account.lowCents < account.cushionCents ? "warn" : "";
              return (
                <li key={account.key}>
                  <span>{account.label}</span>
                  <span className={`status-amount ${tone}`}>{formatMoney(account.lowCents)}</span>
                  <span className="muted">
                    {formatISODay(account.lowISO)} · cushion {formatMoney(account.cushionCents)}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>

        <section className="card">
          <h3>Safe to spend</h3>
          <ul className="status-list">
            {status.safeToSpend.map((entry) => (
              <li key={entry.personId}>
                <span>{data.people.find((p) => p.id === entry.personId)?.name ?? "Someone"}</span>
                <span className="status-amount">{formatMoney(entry.cents)}</span>
                <span className="muted">
                  {entry.untilISO ? `until ${formatISODay(entry.untilISO)}` : "no payday ahead"}
                </span>
              </li>
            ))}
          </ul>
        </section>
      </div>

      {confirmed && bankSetup.text && (
        <section className="card">
          <BankSetupCard setup={bankSetup} />
        </section>
      )}
    </div>
  );
}
