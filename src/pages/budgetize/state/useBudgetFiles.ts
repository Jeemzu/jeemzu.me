import type { BudgetData } from "../types";
import { serializeBackup } from "../lib/backup";
import { downloadBlob } from "../lib/download";
import type { Notice } from "./useBudgetPersistence";

/** Local downloads: JSON backup, Excel export, and the blank import template. */
export function useBudgetFiles(data: BudgetData, start: Date, setNotice: (notice: Notice) => void) {
  function downloadBackup() {
    const stamp = new Date().toISOString().slice(0, 10);
    downloadBlob(
      `budgetize-backup-${stamp}.json`,
      new Blob([serializeBackup(data)], { type: "application/json" }),
    );
    setNotice({
      kind: "info",
      text: "Backup downloaded. This is a local copy — it does not save to the server.",
    });
  }

  async function exportSpreadsheet() {
    try {
      // Dynamic import keeps the xlsx library out of the main bundle.
      const { downloadExportWorkbook } = await import("../lib/spreadsheetExport");
      const stamp = new Date().toISOString().slice(0, 10);
      downloadExportWorkbook(data, start, `budgetize-${stamp}.xlsx`);
    } catch {
      setNotice({
        kind: "error",
        text: "Could not generate the spreadsheet. Please try again.",
      });
    }
  }

  async function downloadTemplate() {
    try {
      // Dynamic import keeps the xlsx library out of the main bundle.
      const { downloadTemplateWorkbook } = await import("../lib/importer");
      downloadTemplateWorkbook();
    } catch {
      setNotice({
        kind: "error",
        text: "Could not generate the spreadsheet template. Please try again.",
      });
    }
  }

  return { downloadBackup, exportSpreadsheet, downloadTemplate };
}
