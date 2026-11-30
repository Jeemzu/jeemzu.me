import { useMemo, useState } from 'react';
import type { BudgetData, PlanSettings, PlanSmoothing } from '../types';
import type { PlanStatus } from '../lib/planStatus';
import type { AccountPlan } from '../lib/plan';
import { formatMoney } from '../lib/money';
import { parseISODate } from '../lib/recurrence';
import { buildBankSetup } from '../lib/bankSetup';
import { MoneyInput } from './inputs';

interface Props {
  data: BudgetData;
  start: Date;
  status: PlanStatus;
  onSettings: (patch: Partial<PlanSettings>) => void;
  onConfirm: (smoothing: PlanSmoothing) => void;
}

const SMOOTHING: { value: PlanSmoothing; label: string; title: string }[] = [
  { value: 'top-up', label: 'One-time top-up', title: 'Lowest steady transfers; cover early shortfalls with a one-time deposit' },
  { value: 'raise', label: 'Higher transfers', title: 'Raise transfers so only charges before the first payday need a top-up' },
];

function day(iso: string | null): string {
  const date = iso ? parseISODate(iso) : null;
  return date ? new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).format(date) : '—';
}

function AccountSummary({ label, plan }: { label: string; plan: AccountPlan }) {
  return (
    <li>
      <span>{label}</span>
      <span title="Lowest balance over the next 12 months">
        Low {formatMoney(plan.lowCents)} on {day(plan.lowISO)}
      </span>
      {plan.topUpCents > 0 && (
        <span className="neg">Top up {formatMoney(plan.topUpCents)} by {day(plan.topUpByISO)}</span>
      )}
    </li>
  );
}

/** Fixed per-paycheck transfers, cushions, and the confirm step that locks them in. */
export function FixedPlanCard({ data, start, status, onSettings, onConfirm }: Props) {
  const [copied, setCopied] = useState(false);
  const bankSetup = useMemo(
    () => buildBankSetup(data, start, status.transfers, status.actions),
    [data, start, status],
  );
  const settings = data.planSettings;
  const variant = status.plan.variants[settings.smoothing];
  const confirmed = data.confirmedPlan;
  const changed = !confirmed || data.people.some((person, i) => {
    const current = confirmed.transfers.find((t) => t.personId === person.id);
    const next = variant.transfers[i];
    return !current
      || current.essentialsPerPaycheckCents !== next.essentialsPerPaycheckCents
      || current.autopayPerPaycheckCents !== next.autopayPerPaycheckCents;
  });

  if (data.people.length === 0) {
    return <p className="muted">Add people and their pay to plan transfers.</p>;
  }

  return (
    <div className="fixed-plan">
      <div className="fixed-plan-settings">
        <div className="strategy-toggle">
          <span id="plan-smoothing-label">Plan</span>
          <div className="seg" role="group" aria-labelledby="plan-smoothing-label">
            {SMOOTHING.map((option) => (
              <button
                key={option.value}
                type="button"
                className={settings.smoothing === option.value ? 'active' : ''}
                title={option.title}
                onClick={() => onSettings({ smoothing: option.value })}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
        <label className="field-label">
          Essentials cushion
          <MoneyInput
            cents={settings.essentialsCushionCents}
            ariaLabel="Essentials cushion"
            onCommit={(essentialsCushionCents) => onSettings({ essentialsCushionCents })}
          />
        </label>
        <label className="field-label">
          Auto-pay cushion
          <MoneyInput
            cents={settings.autopayCushionCents}
            ariaLabel="Auto-pay cushion"
            onCommit={(autopayCushionCents) => onSettings({ autopayCushionCents })}
          />
        </label>
        <label className="field-label">
          Personal cushion
          <MoneyInput
            cents={settings.personalCushionCents}
            ariaLabel="Personal cushion"
            onCommit={(personalCushionCents) => onSettings({ personalCushionCents })}
          />
        </label>
      </div>

      <table className="report-table fixed-plan-table">
        <thead>
          <tr>
            <th>Per paycheck</th>
            <th>Essentials</th>
            <th>Auto-pay</th>
            {confirmed && <th>Current</th>}
          </tr>
        </thead>
        <tbody>
          {data.people.map((person, i) => {
            const next = variant.transfers[i];
            const current = confirmed?.transfers.find((t) => t.personId === person.id);
            return (
              <tr key={person.id}>
                <td>{person.name}</td>
                <td>{formatMoney(next.essentialsPerPaycheckCents)}</td>
                <td>{formatMoney(next.autopayPerPaycheckCents)}</td>
                {confirmed && (
                  <td className="muted">
                    {current
                      ? `${formatMoney(current.essentialsPerPaycheckCents)} / ${formatMoney(current.autopayPerPaycheckCents)}`
                      : '—'}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>

      <ul className="autopay-lines">
        <AccountSummary label="Essentials" plan={variant.essentials} />
        <AccountSummary label="Auto-pay" plan={variant.autopay} />
      </ul>

      <div className="fixed-plan-confirm">
        {confirmed && <span className="muted">Confirmed {day(confirmed.confirmedISO)}</span>}
        <button
          type="button"
          className="btn primary"
          disabled={!changed}
          title={changed ? 'Use these amounts as the transfers set up at the bank' : 'Already in use'}
          onClick={() => onConfirm(settings.smoothing)}
        >
          {confirmed ? 'Update plan' : 'Confirm plan'}
        </button>
      </div>

      {confirmed && bankSetup.text && (
        <div className="bank-setup">
          <div className="bank-setup-head">
            <h4>Bank setup</h4>
            <button
              type="button"
              className="btn"
              onClick={() => {
                void navigator.clipboard.writeText(bankSetup.text).then(() => setCopied(true));
              }}
            >
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
          <ul className="bank-setup-steps">
            {bankSetup.text.split('\n').map((line) => <li key={line}>{line}</li>)}
          </ul>
        </div>
      )}
    </div>
  );
}
