import type { Dispatch } from "react";
import type { BudgetData, DebtPaymentStrategy, MonthRef } from "../types";
import type { AllocationResolver } from "../lib/allocation";
import type { PlanStatus } from "../lib/planStatus";
import { toISODate } from "../lib/paydays";
import type { HistoryAction } from "../state/history";
import { ProjectionView } from "../components/ProjectionView";
import { FixedPlanCard } from "../components/FixedPlanCard";
import { PersonalSplitCard } from "../components/PersonalSplitCard";
import { InfoTip } from "../components/InfoTip";

export const FIXED_PLAN_ANCHOR = "fixed-plan";

interface Props {
  data: BudgetData;
  start: Date;
  weekCount: number;
  rangeLabel: string;
  strategy: DebtPaymentStrategy;
  planStatus: PlanStatus;
  allocationFor: AllocationResolver;
  planMonths: MonthRef[];
  dispatch: Dispatch<HistoryAction>;
}

export function ProjectionsView({
  data,
  start,
  weekCount,
  rangeLabel,
  strategy,
  planStatus,
  allocationFor,
  planMonths,
  dispatch,
}: Props) {
  return (
    <>
      <section className="card">
        <h3>
          {rangeLabel} balance projection
          <InfoTip>
            Balances at the end of each week; click a week to see each
            day. Weeks start on payday, and the first row
            covers the start date (today unless “Plan from” is set)
            through the day before the next payday. Each paycheck is
            carved into auto-pay funding, shared essentials, and a
            personal remainder; every bill and debt drafts from the
            account it&apos;s flagged “Paid from”. Highlighted rows
            include a payday with no pay period, so its
            deposits are unknown rather than zero. Hover a “Payments
            due” cell for the item list.
          </InfoTip>
        </h3>
        <ProjectionView
          data={data}
          start={start}
          weekCount={weekCount}
          strategy={strategy}
          onSetEssentialsBalance={(cents) => dispatch({ type: "set-essentials-balance", cents })}
          onSetAutopayBalance={(cents) => dispatch({ type: "set-autopay-balance", cents })}
        />
      </section>
      <section className="card" id={FIXED_PLAN_ANCHOR}>
        <h3>Fixed transfers</h3>
        <FixedPlanCard
          data={data}
          start={start}
          status={planStatus}
          onSettings={(patch) => dispatch({ type: "set-plan-settings", patch })}
          onConfirm={(smoothing) =>
            dispatch({
              type: "confirm-plan",
              plan: {
                confirmedISO: toISODate(new Date()),
                smoothing,
                transfers: planStatus.plan.variants[smoothing].transfers,
              },
            })
          }
        />
      </section>
      <PersonalSplitCard data={data} months={planMonths} allocationFor={allocationFor} />
    </>
  );
}
