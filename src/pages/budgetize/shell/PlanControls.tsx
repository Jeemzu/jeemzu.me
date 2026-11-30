import type { DebtPaymentStrategy } from "../types";
import { toISODate } from "../lib/paydays";
import { PROJECTION_RANGES, type ProjectionRange } from "../lib/projection";

interface Props {
  strategy: DebtPaymentStrategy;
  onStrategy: (strategy: DebtPaymentStrategy) => void;
  start: Date;
  onStart: (iso: string | null) => void;
  range: ProjectionRange;
  onRange: (range: ProjectionRange) => void;
}

/** Debt strategy, plan start, and projection range for the detail views. */
export function PlanControls({ strategy, onStrategy, start, onStart, range, onRange }: Props) {
  return (
    <div className="view-bar" role="group" aria-label="Planning settings">
      <div className="strategy-toggle">
        <span id="strategy-label">Debt payments</span>
        <div className="seg" role="group" aria-labelledby="strategy-label">
          <button
            type="button"
            className={strategy === "suggested" ? "active" : ""}
            title="Promo payoff amount while a promotion is active, otherwise the minimum"
            onClick={() => onStrategy("suggested")}
          >
            Suggested
          </button>
          <button
            type="button"
            className={strategy === "minimum" ? "active" : ""}
            title="Always the minimum monthly payment"
            onClick={() => onStrategy("minimum")}
          >
            Minimum
          </button>
        </div>
      </div>
      <div className="strategy-toggle">
        <label htmlFor="projection-start">Plan from</label>
        <input
          id="projection-start"
          type="date"
          className="text-input"
          value={toISODate(start)}
          title="Starting balances are as of this date; paychecks, bills, and projections run from here"
          onChange={(e) => onStart(e.target.value || null)}
        />
        <button type="button" className="btn" onClick={() => onStart(null)}>
          From Today
        </button>
      </div>
      <div className="strategy-toggle">
        <label htmlFor="projection-range">Show</label>
        <select
          id="projection-range"
          className="select-input"
          value={range}
          title="How far ahead the projection and warnings look"
          onChange={(e) => onRange(e.target.value as ProjectionRange)}
        >
          {PROJECTION_RANGES.map((r) => (
            <option key={r.value} value={r.value}>
              {r.label}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}
