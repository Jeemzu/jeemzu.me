import { useMemo, useState, type Dispatch } from 'react';
import type { BudgetData, DebtPaymentStrategy, SetupReview } from '../types';
import type { HistoryAction } from '../state/history';
import {
  labelSeries,
  validateProposal,
  type BudgetProposal,
  type SeriesLabel,
} from '../../../utils/budgetAgentApi';
import { applyProposal } from '../lib/proposal';
import { formatMoney } from '../lib/money';
import { formatISODay } from '../lib/dates';
import type { StatementTransaction } from '../lib/statements/parse';
import { detectSeries, toSummary, type DetectedSeries } from '../lib/statements/series';
import {
  buildReviewItems,
  buildSetupProposal,
  findConflicts,
  type ReviewChoice,
  type ReviewChoices,
} from '../lib/statements/setup';
import { linkSetup, replaySetup } from '../lib/statements/replay';
import { LifeTimelineCard } from '../components/LifeTimelineCard';
import { SeriesReview } from '../components/SeriesReview';
import { ProposalPreview } from '../components/ProposalPreview';

interface Props {
  data: BudgetData;
  start: Date;
  weekCount: number;
  strategy: DebtPaymentStrategy;
  today: string;
  dispatch: Dispatch<HistoryAction>;
}

function blankLabel(series: DetectedSeries): SeriesLabel {
  return {
    seriesId: series.id,
    kind: 'ignore',
    label: series.merchant,
    category: null,
    personId: null,
    employer: null,
    matchBillId: null,
    matchPayPeriodId: null,
    lifeEventId: null,
    note: '',
  };
}

export const SETUP_ANCHOR = 'setup-check';

export function SetupView({ data, start, weekCount, strategy, today, dispatch }: Props) {
  const [loading, setLoading] = useState(false);
  const [fileErrors, setFileErrors] = useState<string[]>([]);
  const [transactions, setTransactions] = useState<StatementTransaction[]>([]);
  const [series, setSeries] = useState<DetectedSeries[]>([]);
  const [consent, setConsent] = useState(false);
  const [labels, setLabels] = useState<Record<string, SeriesLabel>>({});
  const [labeling, setLabeling] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [choices, setChoices] = useState<ReviewChoices>({});
  const [proposal, setProposal] = useState<BudgetProposal | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const [building, setBuilding] = useState(false);
  const [acceptDiff, setAcceptDiff] = useState(false);

  const asOfISO = transactions.at(-1)?.dateISO ?? today;
  const items = useMemo(() => buildReviewItems(series, Object.values(labels)), [series, labels]);
  const conflicts = useMemo(() => findConflicts(items, choices, data, asOfISO), [items, choices, data, asOfISO]);
  const confirmedCount = items.filter((item) => choices[item.series.id]?.confirmed).length;
  const replay = useMemo(() => {
    if (!proposal) return null;
    const after = applyProposal(data, proposal.ops);
    return replaySetup(after, linkSetup(items, choices, data, after), series, asOfISO);
  }, [proposal, data, items, choices, series, asOfISO]);

  const resetProposal = () => {
    setProposal(null);
    setNotes([]);
    setAcceptDiff(false);
  };

  const load = async (files: File[]) => {
    if (!files.length) return;
    setLoading(true);
    setMessage(null);
    resetProposal();
    try {
      const { loadStatements } = await import('../lib/statements/files');
      const loaded = await loadStatements(files);
      setTransactions(loaded.transactions);
      setSeries(detectSeries(loaded.transactions));
      setFileErrors(loaded.errors);
      setLabels({});
      setChoices({});
    } catch {
      setFileErrors(['The statements could not be read.']);
    } finally {
      setLoading(false);
    }
  };

  const label = async () => {
    setLabeling(true);
    setMessage(null);
    resetProposal();
    const result = await labelSeries(series.map(toSummary), data, today);
    setLabeling(false);
    if (result.status !== 'ok') {
      setMessage('message' in result ? result.message : 'Sign in as an admin to use the assistant.');
      return;
    }
    setLabels(Object.fromEntries(result.value.labels.map((entry) => [entry.seriesId, entry])));
    if (result.value.dropped.length) setMessage(`Skipped: ${result.value.dropped.join('; ')}`);
  };

  const editLabel = (seriesId: string, patch: Partial<SeriesLabel>) => {
    resetProposal();
    setLabels((current) => {
      const base = current[seriesId] ?? blankLabel(series.find((entry) => entry.id === seriesId)!);
      return { ...current, [seriesId]: { ...base, ...patch } };
    });
    if (patch.kind === 'ignore' || patch.kind === 'transfer') editChoice(seriesId, { confirmed: false });
  };

  const editChoice = (seriesId: string, patch: Partial<ReviewChoice>) => {
    resetProposal();
    setChoices((current) => ({
      ...current,
      [seriesId]: { ...(current[seriesId] ?? { confirmed: false, keepBoth: false }), ...patch },
    }));
  };

  const build = async () => {
    setBuilding(true);
    setMessage(null);
    resetProposal();
    const built = buildSetupProposal(items, choices, data, asOfISO);
    if (!built.proposal) {
      setBuilding(false);
      setNotes(built.warnings);
      setMessage('Nothing to change.');
      return;
    }
    // Same server rules as assistant proposals; nothing is applied until the user chooses Apply.
    const checked = await validateProposal(built.proposal, data);
    setBuilding(false);
    if (checked.status !== 'ok') {
      setMessage('message' in checked ? checked.message : 'Sign in as an admin to use the assistant.');
      return;
    }
    setNotes([...built.warnings, ...checked.value.dropped]);
    if (checked.value.proposal) setProposal(checked.value.proposal);
    else setMessage('None of the changes passed validation.');
  };

  const apply = () => {
    if (!proposal || !replay) return;
    const review: SetupReview = {
      state: replay.passed ? 'passed' : acceptDiff ? 'accepted' : 'pending',
      checkedISO: today,
      driftCents: replay.driftCents,
    };
    dispatch({ type: 'apply-proposal', ops: proposal.ops, setupReview: review });
    resetProposal();
    setChoices({});
    setMessage(review.state === 'pending' ? 'Applied. The fixed plan stays unconfirmed until the difference is accepted.' : 'Applied.');
  };

  const pending = data.setupReview?.state === 'pending' ? data.setupReview : null;

  return (
    <div className="setup-view">
      {pending && (
        <section className="card setup-pending" id={SETUP_ANCHOR}>
          <p>
            Setup differs from recent statements by {formatMoney(pending.driftCents)} (checked {formatISODay(pending.checkedISO)}).
          </p>
          <button
            type="button"
            className="btn"
            onClick={() => dispatch({ type: 'set-setup-review', review: { ...pending, state: 'accepted' } })}
          >
            Accept differences
          </button>
        </section>
      )}

      <LifeTimelineCard data={data} today={today} dispatch={dispatch} />

      <section className="card setup-statements">
        <h3>Statements</h3>
        <label className="btn file-btn">
          {loading ? 'Reading…' : 'Choose statements…'}
          <input
            type="file"
            multiple
            hidden
            accept=".csv,.xlsx,.xls,.pdf"
            disabled={loading}
            onChange={(e) => {
              void load(Array.from(e.target.files ?? []));
              e.target.value = '';
            }}
          />
        </label>
        {fileErrors.map((error) => (
          <p key={error} className="report-error">
            {error}
          </p>
        ))}
        {transactions.length > 0 && (
          <p className="muted">
            {transactions.length} transactions through {formatISODay(asOfISO)} · {series.length} recurring
          </p>
        )}

        {series.length > 0 && (
          <>
            <label className="setup-consent">
              <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
              Send redacted summaries to OpenAI for labeling
            </label>
            <button type="button" className="btn" disabled={!consent || labeling} onClick={() => void label()}>
              {labeling ? 'Labeling…' : 'Label with assistant'}
            </button>
          </>
        )}
        {message && <p className="muted" role="status">{message}</p>}
      </section>

      {items.length > 0 && (
        <section className="card">
          <h3>Recurring items</h3>
          <SeriesReview
            items={items}
            choices={choices}
            conflicts={conflicts}
            people={data.people}
            onLabel={editLabel}
            onChoice={editChoice}
          />
          <div className="proposal-actions">
            <button
              type="button"
              className="btn primary"
              disabled={building || confirmedCount === 0 || conflicts.length > 0}
              onClick={() => void build()}
            >
              {building ? 'Checking…' : 'Preview changes'}
            </button>
          </div>
          {notes.length > 0 && (
            <ul className="setup-notes-list">
              {notes.map((note) => (
                <li key={note} className="report-warning">
                  {note}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {proposal && replay && (
        <ProposalPreview
          data={data}
          start={start}
          weekCount={weekCount}
          strategy={strategy}
          proposal={proposal}
          onApply={apply}
          onDiscard={resetProposal}
        >
          <div className="setup-replay">
            <h5>
              History check · {formatISODay(replay.fromISO)} – {formatISODay(replay.toISO)}
            </h5>
            {replay.rows.length > 0 && (
              <table className="report-table">
                <thead>
                  <tr>
                    <th scope="col">Item</th>
                    <th scope="col">Planned</th>
                    <th scope="col">Statements</th>
                    <th scope="col">Difference</th>
                  </tr>
                </thead>
                <tbody>
                  {replay.rows.map((row) => (
                    <tr key={row.key} className={row.ok ? undefined : 'report-warning'}>
                      <th scope="row">{row.name}</th>
                      <td>{formatMoney(row.expectedCents)}</td>
                      <td>{formatMoney(row.actualCents)}</td>
                      <td className={row.ok ? undefined : 'neg'}>{formatMoney(row.diffCents)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {replay.passed ? (
              <p className="report-ok">Matches recent statements.</p>
            ) : (
              <label className="setup-consent">
                <input type="checkbox" checked={acceptDiff} onChange={(e) => setAcceptDiff(e.target.checked)} />
                Accept the {formatMoney(replay.driftCents)} difference
              </label>
            )}
          </div>
        </ProposalPreview>
      )}
    </div>
  );
}
