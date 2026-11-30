import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import type { MonthlyCheckIn, MonthRef } from "./types";
import { budgetHistoryReducer, initialHistoryState } from "./state/history";
import { useBudgetPersistence, type Notice } from "./state/useBudgetPersistence";
import { useUndoShortcuts } from "./state/useUndoShortcuts";
import { useBudgetFiles } from "./state/useBudgetFiles";
import { addMonths, toISODate } from "./lib/paydays";
import { resolveProjectionStart } from "./lib/recurrence";
import { PROJECTION_RANGES, weeksForRange } from "./lib/projection";
import { createAllocator } from "./lib/allocation";
import { weekStartWeekday } from "./lib/paySchedule";
import { computePlanStatus } from "./lib/planStatus";
import { computeFundingWarnings } from "./lib/warnings";
import { computeDebtPayoffRecommendation } from "./lib/debtRecommendation";
import type { ActionTarget } from "./lib/statusView";
import { DebtPayoffCard } from "./components/DebtPayoffCard";
import { BudgetNotifications, type BudgetNotification } from "./components/BudgetNotifications";
import { BudgetAssistant } from "./components/BudgetAssistant";
import { useProjectionRange } from "./components/useProjectionRange";
import { BudgetShell } from "./shell/BudgetShell";
import { PlanControls } from "./shell/PlanControls";
import { ADMIN_VIEWS, useBudgetView } from "./shell/useBudgetView";
import { StatusView } from "./views/StatusView";
import { MonthView } from "./views/MonthView";
import { ProjectionsView, FIXED_PLAN_ANCHOR } from "./views/ProjectionsView";
import { PersonalView } from "./views/PersonalView";
import { DataView, INCOME_ANCHOR } from "./views/DataView";
import { SetupView, SETUP_ANCHOR } from "./views/SetupView";
import { CheckInView } from "./views/CheckInView";
import { DetailsHome, DetailsNav } from "./views/DetailsView";
import { TimelineView } from "./views/TimelineView";
import { FundingView } from "./views/FundingView";
import { ScenarioView, type ScenarioSeed } from "./views/ScenarioView";
import { getBudgetForecast } from "../../utils/budgetForecastApi";
import { useAuthStore } from "../../stores/authStore";
import UserAuthModal from "../../components/shared/UserAuthModal";
import "./budgetize.css";

// Loaded on demand so the xlsx library stays out of the main bundle.
const ImportWizard = lazy(() =>
  import("./components/ImportWizard").then((m) => ({
    default: m.ImportWizard,
  })),
);

function currentMonth(): MonthRef {
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth() };
}

function Frame({ children }: { children: ReactNode }) {
  return (
    <div className="budgetize">
      <div className="app">{children}</div>
    </div>
  );
}

export default function BudgetizePage() {
  const { isInitialized } = useAuthStore();

  if (!isInitialized) {
    return (
      <Frame>
        <p className="muted">Checking your session…</p>
      </Frame>
    );
  }

  return <BudgetWorkspace />;
}

function BudgetWorkspace() {
  const { isAuthenticated, role } = useAuthStore();
  const canUseAssistant = isAuthenticated && role === "Admin";
  const [state, dispatch] = useReducer(budgetHistoryReducer, initialHistoryState);
  const [monthRef, setMonthRef] = useState<MonthRef>(currentMonth);
  const [importOpen, setImportOpen] = useState(false);
  const [loginOpen, setLoginOpen] = useState(false);
  const [scenarioSeed, setScenarioSeed] = useState<ScenarioSeed | null>(null);
  const [notices, setNotices] = useState<(Notice & { id: string })[]>([]);
  const setNotice = useCallback((notice: Notice) => {
    setNotices((previous) => [...previous, { ...notice, id: crypto.randomUUID() }]);
  }, []);
  const clearNotices = useCallback(() => setNotices([]), []);
  const [requestedView, goToView] = useBudgetView();
  const view = ADMIN_VIEWS.includes(requestedView) && !canUseAssistant ? "status" : requestedView;

  const persistence = useBudgetPersistence({
    state,
    dispatch,
    isAuthenticated,
    setNotice,
    onSignedOut: clearNotices,
  });
  useUndoShortcuts(dispatch, persistence.loadState === "ready");

  const strategy = state.data.debtStrategy;
  const customStartISO = state.data.projectionStartISO;
  const resolvedStartISO = toISODate(resolveProjectionStart(customStartISO));
  const start = useMemo(() => resolveProjectionStart(resolvedStartISO), [resolvedStartISO]);
  const startMonth = useMemo<MonthRef>(
    () => ({ year: start.getFullYear(), month: start.getMonth() }),
    [start],
  );
  const [projectionRange, setProjectionRange] = useProjectionRange();
  const weekCount = useMemo(
    () => weeksForRange(projectionRange, start, weekStartWeekday(state.data.people)),
    [projectionRange, start, state.data.people],
  );
  const rangeLabel = PROJECTION_RANGES.find((r) => r.value === projectionRange)?.label ?? "8 weeks";

  useEffect(() => {
    setMonthRef(startMonth);
  }, [startMonth]);

  const planStatus = useMemo(
    () => computePlanStatus(state.data, start, strategy),
    [state.data, start, strategy],
  );
  const allocationFor = useMemo(
    () => createAllocator(state.data, strategy, planStatus.transfers),
    [state.data, strategy, planStatus],
  );
  const planMonths = useMemo(
    () => Array.from({ length: 12 }, (_, i) => addMonths(startMonth, i)),
    [startMonth],
  );
  const debtRecommendation = useMemo(
    () => computeDebtPayoffRecommendation(state.data, start, planStatus.plan, planStatus.transfers, strategy),
    [state.data, start, planStatus, strategy],
  );
  const fundingWarnings = useMemo(
    () => computeFundingWarnings(state.data, planStatus),
    [state.data, planStatus],
  );
  const files = useBudgetFiles(state.data, start, setNotice);

  if (persistence.loadState === "loading") {
    return (
      <Frame>
        <p className="muted">Loading your budget…</p>
      </Frame>
    );
  }

  if (persistence.loadState === "error") {
    const { resetting } = persistence;
    return (
      <Frame>
        <section className="card hero">
          <h2>Budget unavailable</h2>
          <p>{persistence.loadError}</p>
          <div className="hero-actions">
            <button
              type="button"
              className="btn primary"
              onClick={() => void persistence.load()}
              disabled={resetting}
            >
              Try again
            </button>
            {persistence.unreadable !== null && (
              <>
                <button
                  type="button"
                  className="btn"
                  onClick={persistence.downloadUnreadable}
                  disabled={resetting}
                >
                  Download saved data
                </button>
                <button
                  type="button"
                  className="btn danger"
                  onClick={() => void persistence.startFresh()}
                  disabled={resetting}
                >
                  {resetting ? "Deleting…" : "Delete saved budget & start fresh"}
                </button>
              </>
            )}
          </div>
        </section>
      </Frame>
    );
  }

  const isEmpty =
    state.data.bills.length === 0 &&
    state.data.debts.length === 0 &&
    state.data.people.length === 0;

  const openTarget = (target: ActionTarget) =>
    target === "check-in"
      ? goToView("check-in")
      : target === "plan"
      ? goToView("projections", FIXED_PLAN_ANCHOR)
      : target === "setup"
        ? goToView("setup", SETUP_ANCHOR)
        : goToView("data", INCOME_ANCHOR);

  const recordMonthlyCheckIn = async (checkIn: MonthlyCheckIn): Promise<string | null> => {
    if (!isAuthenticated) {
      dispatch({ type: "record-monthly-check-in", checkIn });
      return null;
    }
    const result = await getBudgetForecast(state.data, checkIn.checkedISO);
    if ("error" in result) return result.error;
    const forecastPeople = new Map(result.day.people.map((person) => [person.personId, person.balanceCents]));
    const people = checkIn.people.map((person) => ({
      ...person,
      forecastBalanceCents: forecastPeople.get(person.personId) ?? person.forecastBalanceCents,
    }));
    const serverCheckIn = {
      ...checkIn,
      forecastEssentialsBalanceCents: result.day.essentialsBalanceCents,
      forecastAutopayBalanceCents: result.day.autopayBalanceCents,
      people,
      driftCents:
        Math.abs(checkIn.essentialsBalanceCents - result.day.essentialsBalanceCents) +
        Math.abs(checkIn.autopayBalanceCents - result.day.autopayBalanceCents) +
        people.reduce((sum, person) => sum + Math.abs(person.actualBalanceCents - person.forecastBalanceCents), 0),
    };
    dispatch({ type: "record-monthly-check-in", checkIn: serverCheckIn });
    return null;
  };

  const notifications: BudgetNotification[] = [
    ...(persistence.conflictId
      ? [
          {
            id: `save-conflict:${persistence.conflictId}`,
            kind: "error" as const,
            content: (
              <>
                <p>
                  This budget was saved on another device, so nothing was saved
                  here. Download a backup of your edits, then reload the newer
                  version.
                </p>
                <div className="notification-actions">
                  <button type="button" className="btn" onClick={files.downloadBackup}>
                    Export backup
                  </button>
                  <button type="button" className="btn" onClick={persistence.reload}>
                    Reload
                  </button>
                </div>
              </>
            ),
          },
        ]
      : []),
    // Status already shows these, so they only appear as notifications on detail views.
    ...(!isEmpty && view !== "status"
      ? fundingWarnings.map((warning) => ({
          id: `funding:${warning.severity}:${warning.message}`,
          kind: warning.severity,
          content: <p>{warning.message}</p>,
        }))
      : []),
    ...(state.data.debts.some((debt) => debt.balanceCents > 0)
      ? [
          {
            id: `debt:${JSON.stringify(debtRecommendation)}`,
            kind: "info" as const,
            content: <DebtPayoffCard recommendation={debtRecommendation} />,
          },
        ]
      : []),
    ...notices.map((notice) => ({
      id: notice.id,
      kind: notice.kind,
      content: (
        <>
          <p>{notice.text}</p>
          <button
            type="button"
            className="btn ghost"
            onClick={() => setNotices((previous) => previous.filter((entry) => entry.id !== notice.id))}
          >
            Dismiss
          </button>
        </>
      ),
    })),
  ];

  return (
    <div
      className="budgetize"
      onFocusCapture={(event) => {
        if (event.target.matches("input, textarea, select")) dispatch({ type: "begin-edit" });
      }}
      onBlurCapture={(event) => {
        if (event.target.matches("input, textarea, select")) dispatch({ type: "end-edit" });
      }}
    >
      <BudgetShell
        view={view}
        onView={(next) => goToView(next)}
        canUseAssistant={canUseAssistant}
        isAuthenticated={isAuthenticated}
        dirty={state.dirty}
        saving={persistence.saving}
        canUndo={state.past.length > 0 || state.editing}
        canRedo={state.future.length > 0}
        onUndo={() => dispatch({ type: "undo" })}
        onRedo={() => dispatch({ type: "redo" })}
        onReload={persistence.reload}
        onSave={() => void persistence.save()}
        onSignIn={() => setLoginOpen(true)}
        onImport={() => setImportOpen(true)}
        onTemplate={() => void files.downloadTemplate()}
        onBackup={files.downloadBackup}
        onSpreadsheet={() => void files.exportSpreadsheet()}
      >
        {isEmpty && (
          <section className="card hero">
            <h2>Welcome!</h2>
            <p>
              Import your Excel budget workbook to pull in your bills, debt
              accounts, and paycheck deposits, or restore a backup (.json).{" "}
              {isAuthenticated
                ? "Choose Save to store your budget so you can pick it up on another machine."
                : "Sign in to save your budget so you can pick it up on another machine."}
            </p>
            <div className="hero-actions">
              <button type="button" className="btn primary" onClick={() => setImportOpen(true)}>
                Import…
              </button>
            </div>
          </section>
        )}

        {view !== "status" && (
          <PlanControls
            strategy={strategy}
            onStrategy={(next) => dispatch({ type: "set-debt-strategy", strategy: next })}
            start={start}
            onStart={(iso) => {
              dispatch({ type: "set-projection-start", iso });
              if (iso === null) setMonthRef(currentMonth());
            }}
            range={projectionRange}
            onRange={setProjectionRange}
          />
        )}

        {view === "status" && !isEmpty && (
          <StatusView data={state.data} start={start} status={planStatus} onOpen={openTarget} />
        )}

        {view === "details" && (
          <DetailsHome onSelect={(next) => goToView(next)} />
        )}

        {(view === "month" || view === "projections" || view === "personal" || view === "data") && (
          <DetailsNav view={view} onSelect={(next) => goToView(next)} />
        )}

        {view === "timeline" && (
          <TimelineView
            data={state.data}
            status={planStatus}
            onScenario={(seed) => {
              setScenarioSeed(seed);
              goToView("scenario");
            }}
            onDetails={(entry) => {
              if (entry.kind === "personal-expense") {
                const anchor = entry.personalExpenseScope === "combined"
                  ? "personal-expenses:combined"
                  : `personal-expenses:${entry.personId ?? ""}`;
                goToView("personal", anchor);
              } else {
                goToView("data", "one-off-entries");
              }
            }}
          />
        )}

        {view === "funding" && (
          <FundingView
            data={state.data}
            start={start}
            allocationFor={allocationFor}
            status={planStatus}
            onDetails={() => goToView("data")}
          />
        )}

        {view === "scenario" && (
          <ScenarioView
            data={state.data}
            start={start}
            strategy={strategy}
            baseline={planStatus}
            seed={scenarioSeed}
            onApply={(scenario, amountCents) => {
              if (scenario.kind === "bill") {
                dispatch({ type: "update-bill", id: scenario.id, patch: { amountCents } });
              } else {
                const debt = state.data.debts.find((item) => item.id === scenario.id);
                if (!debt) return;
                dispatch({
                  type: "update-debt",
                  id: scenario.id,
                  patch: strategy === "suggested" && debt.hasPromotion
                    ? { suggestedPaymentCents: amountCents }
                    : { minPaymentCents: amountCents },
                });
              }
              setScenarioSeed(null);
              goToView("data");
            }}
          />
        )}

        {view === "month" && (
          <MonthView
            data={state.data}
            strategy={strategy}
            allocationFor={allocationFor}
            monthRef={monthRef}
            onMonth={setMonthRef}
            startMonth={startMonth}
            hasCustomStart={customStartISO !== null}
          />
        )}

        {view === "projections" && (
          <ProjectionsView
            data={state.data}
            start={start}
            weekCount={weekCount}
            rangeLabel={rangeLabel}
            strategy={strategy}
            planStatus={planStatus}
            allocationFor={allocationFor}
            planMonths={planMonths}
            dispatch={dispatch}
          />
        )}

        {view === "personal" && (
          <PersonalView
            data={state.data}
            start={start}
            weekCount={weekCount}
            rangeLabel={rangeLabel}
            strategy={strategy}
            allocationFor={allocationFor}
            dispatch={dispatch}
          />
        )}

        {view === "data" && (
          <DataView
            data={state.data}
            start={start}
            strategy={strategy}
            allocationFor={allocationFor}
            dispatch={dispatch}
          />
        )}

        {view === "setup" && (
          <SetupView
            data={state.data}
            start={start}
            weekCount={weekCount}
            strategy={strategy}
            today={toISODate(new Date())}
            dispatch={dispatch}
          />
        )}

        {view === "check-in" && (
          <CheckInView
            data={state.data}
            status={planStatus}
            todayISO={toISODate(new Date())}
            isAuthenticated={isAuthenticated}
            onRecord={recordMonthlyCheckIn}
            onAlerts={(enabled) => dispatch({
              type: "set-action-alerts",
              enabled,
              enabledOnISO: toISODate(new Date()),
            })}
          />
        )}

        {view === "assistant" && (
          <section className="card">
            <h3>Budget assistant</h3>
            <BudgetAssistant
              data={state.data}
              start={start}
              weekCount={weekCount}
              strategy={strategy}
              onApplyProposal={(ops) => dispatch({ type: "apply-proposal", ops })}
            />
          </section>
        )}
      </BudgetShell>

      {createPortal(
        <div className="budgetize budgetize-portal">
          <BudgetNotifications messages={notifications} />
        </div>,
        document.body,
      )}

      {importOpen &&
        createPortal(
          <div className="budgetize budgetize-portal">
            <Suspense
              fallback={
                <div className="overlay">
                  <div className="modal modal-loading">Loading importer…</div>
                </div>
              }
            >
              <ImportWizard
                dirty={state.dirty}
                hasData={!isEmpty}
                onImport={(payload) => {
                  dispatch({ type: "import-data", payload });
                  const parts = [
                    payload.bills && `${payload.bills.length} bills`,
                    payload.debts && `${payload.debts.length} debts`,
                    payload.people && `${payload.people.length} people`,
                  ].filter(Boolean);
                  setNotice({
                    kind: "info",
                    text: `Imported ${parts.join(", ")} from spreadsheet. Choose Save to store it.`,
                  });
                }}
                onRestore={(data) => {
                  dispatch({ type: "restore", data });
                  setNotice({
                    kind: "info",
                    text: `Backup loaded: ${data.bills.length} bills, ${data.debts.length} debts, ${data.people.length} people. Choose Save to store it.`,
                  });
                }}
                onClose={() => setImportOpen(false)}
              />
            </Suspense>
          </div>,
          document.body,
        )}

      <UserAuthModal open={loginOpen} onClose={() => setLoginOpen(false)} defaultTab="login" />
    </div>
  );
}
