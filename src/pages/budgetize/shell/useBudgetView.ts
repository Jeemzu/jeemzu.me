import { useCallback } from "react";
import { useSearchParams } from "wouter";

export const BUDGET_VIEWS = [
  { id: "status", label: "Status", title: "Coverage, transfers, and anything that needs doing" },
  { id: "check-in", label: "Check-in", title: "Compare actual balances with the forecast" },
  { id: "timeline", label: "Timeline", title: "Daily balances and transactions" },
  { id: "funding", label: "Funding", title: "Paychecks, transfers, and monthly obligations" },
  { id: "scenario", label: "Scenario", title: "Preview a proposed budget change" },
  { id: "details", label: "Details", title: "Budget tables, projections, and files" },
  { id: "setup", label: "Setup", title: "Statements, life timeline, and recurring items" },
  { id: "assistant", label: "Assistant", title: "Budget assistant and proposed changes" },
] as const;

export const DETAIL_VIEWS = ["month", "projections", "personal", "data"] as const;
export type DetailView = (typeof DETAIL_VIEWS)[number];

/** Views that call the assistant; admins only. */
export const ADMIN_VIEWS: readonly string[] = ["setup", "assistant"];

export type BudgetView = (typeof BUDGET_VIEWS)[number]["id"] | DetailView;

const isView = (value: string | null): value is BudgetView =>
  BUDGET_VIEWS.some((view) => view.id === value) ||
  DETAIL_VIEWS.some((view) => view === value);

/** Current view from `?view=`; Status when absent or unknown. Navigating pushes history so Back works. */
export function useBudgetView(): [BudgetView, (view: BudgetView, anchorId?: string) => void] {
  const [params, setParams] = useSearchParams();
  const raw = params.get("view");
  const detail = params.get("detail");
  const view: BudgetView = raw === "details" && DETAIL_VIEWS.some((entry) => entry === detail)
    ? detail as DetailView
    : isView(raw) ? raw : "status";

  const go = useCallback(
    (next: BudgetView, anchorId?: string) => {
      setParams((current) => {
        const updated = new URLSearchParams(current);
        updated.delete("detail");
        if (DETAIL_VIEWS.some((entry) => entry === next)) {
          updated.set("view", "details");
          updated.set("detail", next);
        } else if (next === "status") updated.delete("view");
        else updated.set("view", next);
        return updated;
      });
      if (anchorId) {
        // Wait for the new view to render before scrolling to the section.
        requestAnimationFrame(() =>
          document.getElementById(anchorId)?.scrollIntoView({ behavior: "smooth", block: "start" }),
        );
      } else {
        window.scrollTo({ top: 0 });
      }
    },
    [setParams],
  );

  return [view, go];
}
