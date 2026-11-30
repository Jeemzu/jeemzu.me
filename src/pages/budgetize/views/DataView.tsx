import type { Dispatch } from "react";
import type { BudgetData, DebtPaymentStrategy } from "../types";
import { monthlyRecurrence } from "../types";
import type { AllocationResolver } from "../lib/allocation";
import type { HistoryAction } from "../state/history";
import { PeopleEditor } from "../components/PeopleEditor";
import { BillsEditor } from "../components/BillsEditor";
import { DebtsEditor } from "../components/DebtsEditor";
import { OverridesEditor } from "../components/OverridesEditor";
import { OneOffsEditor } from "../components/OneOffsEditor";
import { InfoTip } from "../components/InfoTip";

export const INCOME_ANCHOR = "income";

interface Props {
  data: BudgetData;
  start: Date;
  strategy: DebtPaymentStrategy;
  allocationFor: AllocationResolver;
  dispatch: Dispatch<HistoryAction>;
}

export function DataView({ data, start, strategy, allocationFor, dispatch }: Props) {
  return (
    <>
      <section className="card" id={INCOME_ANCHOR}>
        <h3>
          Income &amp; people
          <InfoTip>
            Each paycheck is carved into auto-pay, shared essentials,
            and whatever is left as personal spending. Dates with no
            pay period stay blank in the projection.
          </InfoTip>
        </h3>
        <PeopleEditor
          data={data}
          allocationFor={allocationFor}
          onAdd={() =>
            dispatch({
              type: "add-person",
              person: {
                id: crypto.randomUUID(),
                name: "New person",
                payPeriods: [],
                personalBalanceCents: 0,
              },
            })
          }
          onUpdate={(id, patch) => dispatch({ type: "update-person", id, patch })}
          onRemove={(id) => dispatch({ type: "remove-person", id })}
        />
      </section>

      <section className="card">
        <h3>Monthly bills</h3>
        <BillsEditor
          bills={data.bills.filter((bill) => !bill.isSubscription)}
          onAdd={() =>
            dispatch({
              type: "add-bill",
              bill: {
                id: crypto.randomUUID(),
                name: "New bill",
                amountCents: 0,
                dueDay: 1,
                paidFrom: "shared",
                ...monthlyRecurrence(),
              },
            })
          }
          onUpdate={(id, patch) => dispatch({ type: "update-bill", id, patch })}
          onRemove={(id) => dispatch({ type: "remove-bill", id })}
        />
      </section>

      <section className="card">
        <h3>
          Subscriptions
          <InfoTip>
            Subscriptions use the same schedules, funding, and
            calculations as monthly bills.
          </InfoTip>
        </h3>
        <BillsEditor
          section="subscriptions"
          bills={data.bills.filter((bill) => bill.isSubscription)}
          onAdd={() =>
            dispatch({
              type: "add-bill",
              bill: {
                id: crypto.randomUUID(),
                name: "New subscription",
                isSubscription: true,
                amountCents: 0,
                dueDay: 1,
                paidFrom: "shared",
                ...monthlyRecurrence(),
              },
            })
          }
          onUpdate={(id, patch) => dispatch({ type: "update-bill", id, patch })}
          onRemove={(id) => dispatch({ type: "remove-bill", id })}
        />
      </section>

      <section className="card">
        <h3>Debt accounts</h3>
        <DebtsEditor
          debts={data.debts}
          strategy={strategy}
          asOf={start}
          onAdd={() =>
            dispatch({
              type: "add-debt",
              debt: {
                id: crypto.randomUUID(),
                name: "New debt",
                balanceCents: 0,
                minPaymentCents: 0,
                suggestedPaymentCents: null,
                hasPromotion: false,
                interestRateBps: null,
                promoEndISO: null,
                postPromoRateBps: null,
                dueDay: 1,
                paidFrom: "autopay",
                ...monthlyRecurrence(),
              },
            })
          }
          onUpdate={(id, patch) => dispatch({ type: "update-debt", id, patch })}
          onRemove={(id) => dispatch({ type: "remove-debt", id })}
        />
      </section>

      <div className="card-row">
        <section className="card">
          <h3>
            Temporary changes
            <InfoTip>
              Pause or re-price a bill or debt for a stretch of time.
              The item itself stays as it is and resumes on its own
              once the range ends.
            </InfoTip>
          </h3>
          <OverridesEditor
            overrides={data.overrides}
            bills={data.bills}
            debts={data.debts}
            onAdd={(override) => dispatch({ type: "add-override", override })}
            onUpdate={(id, patch) => dispatch({ type: "update-override", id, patch })}
            onRemove={(id) => dispatch({ type: "remove-override", id })}
          />
        </section>

        <section className="card" id="one-off-entries">
          <h3>One-time entries</h3>
          <OneOffsEditor
            oneOffs={data.oneOffs}
            people={data.people}
            onAdd={(event) => dispatch({ type: "add-one-off", event })}
            onUpdate={(id, patch) => dispatch({ type: "update-one-off", id, patch })}
            onRemove={(id) => dispatch({ type: "remove-one-off", id })}
          />
        </section>
      </div>
    </>
  );
}
