import { useCallback, useEffect, useRef, useState, type Dispatch } from "react";
import { emptyBudget } from "../types";
import { parseBudgetData } from "../lib/backup";
import { downloadBlob } from "../lib/download";
import { useAuthStore } from "../../../stores/authStore";
import { deleteBudget, loadBudget, saveBudget } from "../../../utils/budgetApi";
import type { BudgetHistoryState, HistoryAction } from "./history";

export interface Notice {
  kind: "info" | "error";
  text: string;
}

export type LoadState = "loading" | "ready" | "error";

interface Options {
  state: BudgetHistoryState;
  dispatch: Dispatch<HistoryAction>;
  isAuthenticated: boolean;
  setNotice: (notice: Notice) => void;
  /** Called after sign-out wipes the workspace. */
  onSignedOut: () => void;
}

/**
 * Server load/save for the signed-in budget: explicit save with revision
 * conflicts (409), adopting guest edits on sign-in, and recovery when the saved
 * budget can't be read. Guests stay on an in-memory budget.
 */
export function useBudgetPersistence({
  state,
  dispatch,
  isAuthenticated,
  setNotice,
  onSignedOut,
}: Options) {
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [loadError, setLoadError] = useState("");
  // Raw server payload that failed validation; enables backup + reset on the error screen.
  const [unreadable, setUnreadable] = useState<unknown>(null);
  const [resetting, setResetting] = useState(false);
  const [revision, setRevision] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [conflictId, setConflictId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoadState("loading");
    setConflictId(null);
    setUnreadable(null);
    const result = await loadBudget();

    if (result.status === "ok") {
      const parsed = parseBudgetData(result.data);
      if (!parsed.ok) {
        setUnreadable(result.data ?? {});
        setLoadState("error");
        setLoadError(`Your saved budget could not be read: ${parsed.error}`);
        return;
      }
      dispatch({ type: "hydrate", data: parsed.data });
      setRevision(result.revision);
      setLoadState("ready");
      return;
    }

    if (result.status === "empty") {
      dispatch({ type: "hydrate", data: emptyBudget() });
      setRevision(null);
      setLoadState("ready");
      return;
    }

    // Editing stays blocked on failure so a later save cannot replace data we never read.
    setLoadState("error");
    setLoadError(
      result.status === "unauthorized"
        ? "Your session has expired. Sign in again to load your budget."
        : "Could not reach the server to load your budget.",
    );
  }, [dispatch]);

  useEffect(() => {
    // Guests edit a blank in-memory budget; there is nothing to fetch.
    if (!useAuthStore.getState().isAuthenticated) {
      setLoadState("ready");
      return;
    }
    void load();
  }, [load]);

  // Kept in a ref so the auth-transition effect reads fresh edits without re-running on every keystroke.
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  const adoptSignIn = useCallback(async () => {
    if (!stateRef.current.dirty) {
      await load();
      return;
    }
    // Guest edits exist — fetch quietly instead of replacing the workspace.
    const result = await loadBudget();
    if (result.status === "empty") {
      setRevision(null);
      setNotice({
        kind: "info",
        text: "Signed in. Choose Save to store your budget.",
      });
      return;
    }
    if (result.status === "ok") {
      const keepEdits = window.confirm(
        "You already have a saved budget. Keep your current edits? Saving will then overwrite the saved budget. Cancel loads the saved budget instead.",
      );
      if (keepEdits) {
        setRevision(result.revision);
        setNotice({
          kind: "info",
          text: "Your edits are kept. Choose Save to overwrite your saved budget.",
        });
        return;
      }
      const parsed = parseBudgetData(result.data);
      if (!parsed.ok) {
        setNotice({
          kind: "error",
          text: `Your saved budget could not be read: ${parsed.error}`,
        });
        return;
      }
      dispatch({ type: "hydrate", data: parsed.data });
      setRevision(result.revision);
      return;
    }
    setNotice({
      kind: "error",
      text: "Could not load your saved budget. Your edits are still here.",
    });
  }, [load, setNotice, dispatch]);

  const onSignedOutRef = useRef(onSignedOut);
  useEffect(() => {
    onSignedOutRef.current = onSignedOut;
  }, [onSignedOut]);

  const wasAuthenticated = useRef(isAuthenticated);
  useEffect(() => {
    if (isAuthenticated === wasAuthenticated.current) return;
    wasAuthenticated.current = isAuthenticated;
    if (isAuthenticated) {
      void adoptSignIn();
      return;
    }
    // Signing out clears the budget so it never lingers on a shared screen.
    dispatch({ type: "hydrate", data: emptyBudget() });
    setRevision(null);
    setConflictId(null);
    onSignedOutRef.current();
    setLoadState("ready");
  }, [isAuthenticated, adoptSignIn, dispatch]);

  useEffect(() => {
    if (!state.dirty) return;
    const handler = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [state.dirty]);

  async function save() {
    if (saving) return;
    // Captured so edits made during the request stay marked as unsaved.
    const snapshot = state.data;
    const parsed = parseBudgetData(snapshot);
    if (!parsed.ok) {
      setNotice({ kind: "error", text: parsed.error });
      return;
    }
    setSaving(true);
    const result = await saveBudget(snapshot, revision);
    setSaving(false);

    if (result.status === "ok") {
      setRevision(result.revision);
      setConflictId(null);
      dispatch({ type: "mark-saved", data: snapshot });
      setNotice({ kind: "info", text: "Budget saved." });
      return;
    }
    if (result.status === "conflict") {
      setConflictId(crypto.randomUUID());
      return;
    }
    setNotice({
      kind: "error",
      text:
        result.status === "unauthorized"
          ? "Your session has expired, so nothing was saved. Sign in again."
          : "Could not reach the server, so nothing was saved. Your edits are still here.",
    });
  }

  function reload() {
    if (
      state.dirty &&
      !window.confirm(
        "Reloading replaces your unsaved edits with the saved budget. Continue?",
      )
    ) {
      return;
    }
    void load();
  }

  function downloadUnreadable() {
    const stamp = new Date().toISOString().slice(0, 10);
    downloadBlob(
      `budgetize-unreadable-${stamp}.json`,
      new Blob([JSON.stringify(unreadable, null, 2)], {
        type: "application/json",
      }),
    );
  }

  async function startFresh() {
    if (
      !window.confirm(
        "Permanently delete your saved budget from the server and start with an empty one? This cannot be undone.",
      )
    ) {
      return;
    }
    setResetting(true);
    const result = await deleteBudget();
    setResetting(false);

    if (result.status !== "ok") {
      setLoadError(
        result.status === "unauthorized"
          ? "Your session has expired. Sign in again to delete your saved budget."
          : "Could not reach the server, so your saved budget was not deleted.",
      );
      return;
    }
    dispatch({ type: "hydrate", data: emptyBudget() });
    setRevision(null);
    setUnreadable(null);
    setLoadState("ready");
    setNotice({
      kind: "info",
      text: "Saved budget deleted. Import a spreadsheet or add data, then choose Save.",
    });
  }

  return {
    loadState,
    loadError,
    unreadable,
    resetting,
    saving,
    conflictId,
    load,
    save,
    reload,
    downloadUnreadable,
    startFresh,
  };
}
