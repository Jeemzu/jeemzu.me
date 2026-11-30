import { useMemo } from "react";
import type { BudgetData, DebtPaymentStrategy, MonthRef } from "../types";
import type { AllocationResolver } from "../lib/allocation";
import { computeMonthSummary } from "../lib/schedule";
import { addMonths, monthLabel } from "../lib/paydays";
import { SummaryCards } from "../components/SummaryCards";
import { CalendarView } from "../components/CalendarView";
import { UpcomingList } from "../components/UpcomingList";
import { CategoryBreakdown } from "../components/CategoryBreakdown";

interface Props {
  data: BudgetData;
  strategy: DebtPaymentStrategy;
  allocationFor: AllocationResolver;
  monthRef: MonthRef;
  onMonth: (ref: MonthRef) => void;
  startMonth: MonthRef;
  hasCustomStart: boolean;
}

export function MonthView({ data, strategy, allocationFor, monthRef, onMonth, startMonth, hasCustomStart }: Props) {
  const summary = useMemo(
    () => computeMonthSummary(data, monthRef.year, monthRef.month, strategy, allocationFor),
    [data, monthRef, strategy, allocationFor],
  );

  return (
    <>
      <section className="month-row">
        <div className="month-nav">
          <button
            type="button"
            className="btn"
            onClick={() => onMonth(addMonths(monthRef, -1))}
            aria-label="Previous month"
          >
            ‹
          </button>
          <h2>{monthLabel(monthRef)}</h2>
          <button
            type="button"
            className="btn"
            onClick={() => onMonth(addMonths(monthRef, 1))}
            aria-label="Next month"
          >
            ›
          </button>
          <button type="button" className="btn ghost" onClick={() => onMonth(startMonth)}>
            {hasCustomStart ? "Start" : "Today"}
          </button>
        </div>
        <SummaryCards monthRef={monthRef} summary={summary} />
      </section>

      <div className="columns">
        <section className="card">
          <h3>Calendar</h3>
          <CalendarView monthRef={monthRef} summary={summary} />
        </section>
        <aside className="side-col">
          <section className="card">
            <h3>This month</h3>
            <UpcomingList monthRef={monthRef} summary={summary} />
          </section>
          <section className="card">
            <h3>By category</h3>
            <CategoryBreakdown categories={summary.categories} />
          </section>
        </aside>
      </div>
    </>
  );
}
