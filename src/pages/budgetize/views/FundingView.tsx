import type { BudgetData, MonthRef } from "../types";
import type { AllocationResolver } from "../lib/allocation";
import type { PlanStatus } from "../lib/planStatus";
import { formatMoney } from "../lib/money";
import { monthLabel } from "../lib/paydays";

interface Props {
  data: BudgetData;
  start: Date;
  allocationFor: AllocationResolver;
  status: PlanStatus;
  onDetails: () => void;
}

export function FundingView({ data, start, allocationFor, status, onDetails }: Props) {
  const month: MonthRef = { year: start.getFullYear(), month: start.getMonth() };
  const allocation = allocationFor(month);

  return (
    <div className="funding-view">
      <section className="card">
        <h2>{monthLabel(month)} funding</h2>
        <p className="muted">Paycheck contributions flow into fixed account lanes before personal spending.</p>
        <div className="funding-people">
          {allocation.people.map((person, index) => {
            const transfer = status.transfers[index];
            return (
              <article className="funding-person" key={person.personId}>
                <h3>{person.name}</h3>
                <div className="funding-flow">
                  <div><span>Gross pay</span><strong>{formatMoney(person.grossMonthlyCents)}</strong></div>
                  <span className="funding-arrow" aria-hidden="true">→</span>
                  <div><span>Essentials</span><strong>{formatMoney(transfer?.essentialsPerPaycheckCents ?? 0)} / paycheck</strong></div>
                  <span className="funding-arrow" aria-hidden="true">→</span>
                  <div><span>Auto-pay</span><strong>{formatMoney(transfer?.autopayPerPaycheckCents ?? 0)} / paycheck</strong></div>
                  <span className="funding-arrow" aria-hidden="true">→</span>
                  <div><span>Personal / paycheck</span><strong>{formatMoney(person.personalPerPaycheckCents)}</strong></div>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      <div className="funding-lanes">
        <section className="card funding-lane">
          <h3>Essentials</h3>
          <strong>{formatMoney(allocation.essentialsNeedCents)} due this month</strong>
          <p className="muted">
            Bills {formatMoney(allocation.essentialsNeed.billsCents)} · debt {formatMoney(allocation.essentialsNeed.debtCents)} · one-time {formatMoney(allocation.essentialsNeed.oneOffCents)}
          </p>
          <p className="muted">Cushion {formatMoney(data.planSettings.essentialsCushionCents)}</p>
        </section>
        <section className="card funding-lane">
          <h3>Auto-pay</h3>
          <strong>{formatMoney(allocation.autopayNeedCents)} due this month</strong>
          <p className="muted">
            Bills {formatMoney(allocation.autopayNeed.billsCents)} · debt {formatMoney(allocation.autopayNeed.debtCents)} · one-time {formatMoney(allocation.autopayNeed.oneOffCents)}
          </p>
          <p className="muted">Cushion {formatMoney(data.planSettings.autopayCushionCents)}</p>
        </section>
      </div>
      <button type="button" className="btn" onClick={onDetails}>Review obligations</button>
    </div>
  );
}
