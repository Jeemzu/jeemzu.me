import { useEffect, type Dispatch } from "react";
import type { HistoryAction } from "./history";

/** Ctrl/Cmd+Z undo and Ctrl+Y / Ctrl/Cmd+Shift+Z redo, outside form fields. */
export function useUndoShortcuts(dispatch: Dispatch<HistoryAction>, enabled: boolean) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || !enabled) return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.matches("input, textarea, select") || target.isContentEditable)
      )
        return;
      const key = event.key.toLowerCase();
      if (key === "z" || (key === "y" && !event.metaKey)) {
        event.preventDefault();
        dispatch({ type: key === "y" || event.shiftKey ? "redo" : "undo" });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [dispatch, enabled]);
}
