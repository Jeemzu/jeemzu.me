import type { Dispatch } from "react";
import type { BudgetData, DebtPaymentStrategy, PersonalExpense } from "../types";
import type { AllocationResolver } from "../lib/allocation";
import type { HistoryAction } from "../state/history";
import { ProjectionView } from "../components/ProjectionView";
import { PersonalExpensesEditor } from "../components/PersonalExpensesEditor";
import { InfoTip } from "../components/InfoTip";

interface Props {
  data: BudgetData;
  start: Date;
  weekCount: number;
  rangeLabel: string;
  strategy: DebtPaymentStrategy;
  allocationFor: AllocationResolver;
  dispatch: Dispatch<HistoryAction>;
}

export function PersonalView({ data, start, weekCount, rangeLabel, strategy, allocationFor, dispatch }: Props) {
  const expenseHandlers = {
    onAdd: (expense: PersonalExpense) => dispatch({ type: "add-personal-expense", expense }),
    onUpdate: (id: string, patch: Partial<Omit<PersonalExpense, "id">>) =>
      dispatch({ type: "update-personal-expense", id, patch }),
    onRemove: (id: string) => dispatch({ type: "remove-personal-expense", id }),
  };
  const setPersonalBalance = (id: string, cents: number) =>
    dispatch({ type: "update-person", id, patch: { personalBalanceCents: cents } });

  return (
    <>
      <section className="card" id="personal-expenses:combined">
        <h3>
          Combined spending plan
          <InfoTip>
            Expenses are split by each person&apos;s monthly paycheck
            remainder after auto-pay and essentials. Missing income
            uses an equal split marked with *. Negative remainders
            contribute no weight; if all remainders are zero or
            negative, the split is equal. Recurring expenses
            recalculate shares for each charge month.
          </InfoTip>
        </h3>
        <PersonalExpensesEditor
          expenses={data.personalExpenses ?? []}
          people={data.people}
          personId={null}
          start={start}
          allocationFor={allocationFor}
          {...expenseHandlers}
        />
      </section>
      <section className="card">
        <h3>
          {rangeLabel} combined personal projection
          <InfoTip>
            Personal balances only. In includes paycheck remainders
            and personal deposits. Combined plan and own expenses both
            reduce the balance. Expand a week for daily balances;
            highlighted rows have unknown income or provisional equal
            splits.
          </InfoTip>
        </h3>
        <ProjectionView
          data={data}
          start={start}
          weekCount={weekCount}
          strategy={strategy}
          personalPersonId={null}
          onSetPersonalBalance={setPersonalBalance}
        />
      </section>
      {data.people.map((person) => (
        <section className="card" key={person.id} id={`personal-expenses:${person.id}`}>
          <h3>{person.name} — personal plan</h3>
          <PersonalExpensesEditor
            expenses={data.personalExpenses ?? []}
            people={data.people}
            personId={person.id}
            start={start}
            allocationFor={allocationFor}
            {...expenseHandlers}
          />
          <ProjectionView
            data={data}
            start={start}
            weekCount={weekCount}
            strategy={strategy}
            personalPersonId={person.id}
            onSetPersonalBalance={setPersonalBalance}
          />
        </section>
      ))}
    </>
  );
}
