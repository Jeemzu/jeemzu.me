import { useRef, type ReactNode } from "react";
import { Link } from "wouter";
import { FaDownload, FaFileExport, FaHouse, FaUpload } from "react-icons/fa6";
import { ADMIN_VIEWS, BUDGET_VIEWS, type BudgetView } from "./useBudgetView";

interface Props {
  view: BudgetView;
  onView: (view: BudgetView) => void;
  canUseAssistant: boolean;
  isAuthenticated: boolean;
  dirty: boolean;
  saving: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onReload: () => void;
  onSave: () => void;
  onSignIn: () => void;
  onImport: () => void;
  onTemplate: () => void;
  onBackup: () => void;
  onSpreadsheet: () => void;
  children: ReactNode;
}

/** Full-screen Budgetize frame: home link, view nav, save/undo, and file actions. */
export function BudgetShell({
  view,
  onView,
  canUseAssistant,
  isAuthenticated,
  dirty,
  saving,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onReload,
  onSave,
  onSignIn,
  onImport,
  onTemplate,
  onBackup,
  onSpreadsheet,
  children,
}: Props) {
  const menuRef = useRef<HTMLDetailsElement>(null);
  const fromMenu = (action: () => void) => () => {
    if (menuRef.current) menuRef.current.open = false;
    action();
  };
  const views = BUDGET_VIEWS.filter((entry) => !ADMIN_VIEWS.includes(entry.id) || canUseAssistant);

  return (
    <div className="app-shell">
      <header className="app-bar">
        <div className="app-bar-start">
          <Link href="/" className="home-link" aria-label="jeemzu.me home" title="jeemzu.me">
            <FaHouse aria-hidden="true" />
          </Link>
          <span className="app-title">Budgetize</span>
        </div>

        <nav className="app-nav" aria-label="Budgetize views">
          {views.map((entry) => (
            <button
              key={entry.id}
              type="button"
              className={`app-nav-item${entry.id === "status" ? " primary" : ""}`}
              aria-current={view === entry.id ? "page" : undefined}
              title={entry.title}
              onClick={() => onView(entry.id)}
            >
              {entry.label}
            </button>
          ))}
        </nav>

        <div className="app-bar-end">
          <span className={`save-status${dirty ? " dirty" : ""}`}>
            {!isAuthenticated ? "Guest mode" : dirty ? "● Unsaved" : "✓ Saved"}
          </span>
          <button
            type="button"
            className="btn"
            disabled={!canUndo}
            title="Undo last budget edit (Ctrl/Cmd+Z outside a field)"
            onClick={onUndo}
          >
            Undo
          </button>
          <button
            type="button"
            className="btn"
            disabled={!canRedo}
            title="Redo last undone edit (Ctrl/Cmd+Shift+Z outside a field)"
            onClick={onRedo}
          >
            Redo
          </button>
          <details className="app-menu" ref={menuRef}>
            <summary className="btn">Files</summary>
            <div className="app-menu-list" role="menu">
              <button
                type="button"
                role="menuitem"
                title="Import an Excel budget workbook or restore a JSON backup"
                onClick={fromMenu(onImport)}
              >
                <FaUpload aria-hidden="true" /> Import…
              </button>
              <button
                type="button"
                role="menuitem"
                title="Blank Excel workbook to fill in and import"
                onClick={fromMenu(onTemplate)}
              >
                <FaDownload aria-hidden="true" /> Download template
              </button>
              <button
                type="button"
                role="menuitem"
                title="JSON backup that can restore your budget; does not save to your account"
                onClick={fromMenu(onBackup)}
              >
                <FaDownload aria-hidden="true" /> Export backup
              </button>
              <button
                type="button"
                role="menuitem"
                title="Every table as an Excel sheet; use a JSON backup to restore"
                onClick={fromMenu(onSpreadsheet)}
              >
                <FaFileExport aria-hidden="true" /> Export spreadsheet
              </button>
              {isAuthenticated && (
                <button
                  type="button"
                  role="menuitem"
                  title="Replace this workspace with the saved budget"
                  disabled={saving}
                  onClick={fromMenu(onReload)}
                >
                  Reload saved
                </button>
              )}
            </div>
          </details>
          {isAuthenticated ? (
            <button
              type="button"
              className="btn primary"
              onClick={onSave}
              disabled={saving || !dirty}
            >
              {saving ? "Saving…" : "Save"}
            </button>
          ) : (
            <button type="button" className="btn primary" onClick={onSignIn}>
              Sign in to save
            </button>
          )}
        </div>
      </header>

      <main className="app-main">{children}</main>
    </div>
  );
}
