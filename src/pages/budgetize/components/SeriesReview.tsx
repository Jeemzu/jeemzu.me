import type { PersonIncome } from '../types';
import type { SeriesLabel } from '../../../utils/budgetAgentApi';
import { formatMoney } from '../lib/money';
import { formatISODay } from '../lib/dates';
import type { ReviewChoice, ReviewChoices, ReviewConflict, ReviewItem, ReviewKind } from '../lib/statements/setup';

const KINDS: { value: ReviewKind; label: string }[] = [
  { value: 'bill', label: 'Bill' },
  { value: 'subscription', label: 'Subscription' },
  { value: 'income', label: 'Pay' },
  { value: 'transfer', label: 'Transfer' },
  { value: 'ignore', label: 'Ignore' },
];
const STATUS_LABEL = { active: 'Active', ended: 'Ended', replaced: 'Replaced', uncertain: 'Uncertain' } as const;

/** Lowercase, allowed characters only; null when nothing usable is left. */
function cleanCategory(value: string): string | null {
  const cleaned = value.toLowerCase().replace(/[^a-z0-9 &/-]/g, '').trimStart().slice(0, 60);
  return /^[a-z]/.test(cleaned) ? cleaned : null;
}

interface Props {
  items: ReviewItem[];
  choices: ReviewChoices;
  conflicts: ReviewConflict[];
  people: PersonIncome[];
  onLabel: (seriesId: string, patch: Partial<SeriesLabel>) => void;
  onChoice: (seriesId: string, patch: Partial<ReviewChoice>) => void;
}

export function SeriesReview({ items, choices, conflicts, people, onLabel, onChoice }: Props) {
  const conflictFor = (id: string) => conflicts.find((conflict) => conflict.seriesIds.includes(id));
  const nameOf = (id: string | null) => items.find((item) => item.series.id === id)?.label?.label;

  return (
    <div className="setup-review">
      {conflicts.length > 0 && (
        <ul className="setup-conflicts" role="alert">
          {conflicts.map((conflict) => (
            <li key={conflict.seriesIds.join()} className="report-warning">
              {conflict.message}
              {conflict.existing.length > 0 && ` Already in budget: ${conflict.existing.join(', ')}.`}
            </li>
          ))}
        </ul>
      )}
      <ul className="setup-series">
        {items.map((item) => {
          const { series, label } = item;
          const choice = choices[series.id] ?? { confirmed: false, keepBoth: false };
          const conflict = conflictFor(series.id);
          const planned = item.kind !== 'ignore' && item.kind !== 'transfer';
          return (
            <li key={series.id} className={`setup-item setup-${item.status}${conflict ? ' setup-conflict' : ''}`}>
              <div className="setup-item-head">
                <label className="setup-confirm">
                  <input
                    type="checkbox"
                    checked={choice.confirmed}
                    disabled={!planned}
                    onChange={(e) => onChoice(series.id, { confirmed: e.target.checked })}
                  />
                  <span className="setup-item-name">{label?.label ?? series.merchant}</span>
                </label>
                <span className={`status-tag setup-status-${item.status}`}>
                  {STATUS_LABEL[item.status]}
                  {item.replacedBy && ` by ${nameOf(item.replacedBy) ?? 'another item'}`}
                </span>
                <span className={series.direction === 'credit' ? 'pos' : undefined}>
                  {series.direction === 'credit' ? '+' : '−'}
                  {formatMoney(series.typicalCents)}
                </span>
                <span className="muted">
                  {series.cadence} · {series.count}× · {formatISODay(series.firstISO)} – {formatISODay(series.lastISO)}
                </span>
              </div>
              {series.amountChanges.length > 0 && (
                <p className="muted setup-changes">
                  {series.amountChanges.map((change) => `${formatMoney(change.cents)} from ${formatISODay(change.fromISO)}`).join(' · ')}
                </p>
              )}
              {label?.note && <p className="muted setup-changes">{label.note}</p>}
              <div className="setup-item-fields">
                <select
                  className="select-input"
                  aria-label="Type"
                  value={item.kind}
                  onChange={(e) => onLabel(series.id, { kind: e.target.value as ReviewKind })}
                >
                  {KINDS.map((kind) => (
                    <option key={kind.value} value={kind.value}>
                      {kind.label}
                    </option>
                  ))}
                </select>
                {planned && (
                  <input
                    className="text-input"
                    aria-label="Name"
                    value={label?.label ?? series.merchant}
                    maxLength={200}
                    onChange={(e) => onLabel(series.id, { label: e.target.value })}
                  />
                )}
                {(item.kind === 'bill' || item.kind === 'subscription') && (
                  <input
                    className="text-input"
                    aria-label="Category"
                    placeholder="Category"
                    value={label?.category ?? ''}
                    onChange={(e) => onLabel(series.id, { category: cleanCategory(e.target.value) })}
                  />
                )}
                {item.kind === 'income' && (
                  <select
                    className="select-input"
                    aria-label="Person"
                    value={label?.personId ?? ''}
                    onChange={(e) => onLabel(series.id, { personId: e.target.value || null })}
                  >
                    <option value="">Whose pay?</option>
                    {people.map((person) => (
                      <option key={person.id} value={person.id}>
                        {person.name}
                      </option>
                    ))}
                  </select>
                )}
                {conflict?.confirmable && (
                  <label className="setup-keep-both">
                    <input
                      type="checkbox"
                      checked={choice.keepBoth}
                      onChange={(e) => onChoice(series.id, { keepBoth: e.target.checked })}
                    />
                    Keep both
                  </label>
                )}
              </div>
              <details>
                <summary>{series.transactions.length} transactions</summary>
                <table className="report-table">
                  <tbody>
                    {series.transactions.map((tx) => (
                      <tr key={tx.id}>
                        <td>{formatISODay(tx.dateISO)}</td>
                        <td>{tx.description}</td>
                        <td className={tx.amountCents < 0 ? 'neg' : 'pos'}>{formatMoney(tx.amountCents)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </details>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
