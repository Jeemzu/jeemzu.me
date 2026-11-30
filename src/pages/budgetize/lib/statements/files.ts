import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { read, utils } from 'xlsx';
import { dedupeTransactions, parseStatementLines, parseStatementRows, type StatementTransaction } from './parse';

GlobalWorkerOptions.workerSrc = workerUrl;

export interface LoadedStatements {
  transactions: StatementTransaction[];
  skipped: number;
  errors: string[];
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** The statement's closing date, taken as the latest full date printed in it. */
export function statementEnd(text: string): { year: number; month: number } | null {
  let best: { year: number; month: number } | null = null;
  const consider = (year: number, month: number) => {
    if (year < 2000 || year > 2100 || month < 1 || month > 12) return;
    if (!best || year > best.year || (year === best.year && month > best.month)) best = { year, month };
  };
  for (const match of text.matchAll(/\b(\d{1,2})\/\d{1,2}\/(\d{4})\b/g)) consider(Number(match[2]), Number(match[1]));
  for (const match of text.matchAll(/\b([A-Za-z]{3})[a-z]*\.? \d{1,2}, (\d{4})\b/g)) {
    consider(Number(match[2]), MONTHS.indexOf(match[1].toLowerCase()) + 1);
  }
  return best;
}

async function pdfLines(file: File): Promise<string[]> {
  const task = getDocument({ data: await file.arrayBuffer() });
  try {
    const pdf = await task.promise;
    const lines: string[] = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      const rows = new Map<number, { x: number; text: string }[]>();
      for (const item of content.items) {
        if (!('str' in item) || !item.str.trim()) continue;
        const y = Math.round(item.transform[5] / 2);
        rows.set(y, [...(rows.get(y) ?? []), { x: item.transform[4], text: item.str }]);
      }
      for (const y of [...rows.keys()].sort((a, b) => b - a)) {
        lines.push(rows.get(y)!.sort((a, b) => a.x - b.x).map((cell) => cell.text).join(' '));
      }
      page.cleanup();
    }
    return lines;
  } finally {
    await task.destroy();
  }
}

/** Reads statements in the browser. Tables are preferred; PDFs need a text layer. */
export async function loadStatements(files: File[]): Promise<LoadedStatements> {
  const all: StatementTransaction[] = [];
  const errors: string[] = [];
  let skipped = 0;
  for (const file of files) {
    const extension = file.name.split('.').pop()?.toLowerCase();
    try {
      if (extension === 'pdf') {
        const lines = await pdfLines(file);
        if (!lines.length) {
          errors.push(`${file.name}: no readable text. Scanned PDFs are not supported; export CSV instead.`);
          continue;
        }
        const end = statementEnd(lines.join('\n'));
        const today = new Date();
        const result = parseStatementLines(lines, file.name, end?.year ?? today.getFullYear(), end?.month ?? today.getMonth() + 1);
        if (result.ok) {
          all.push(...result.transactions);
          skipped += result.skipped;
        } else errors.push(result.error);
      } else if (extension === 'csv' || extension === 'xlsx' || extension === 'xls') {
        const workbook = read(await file.arrayBuffer(), { type: 'array', cellFormula: false, raw: extension === 'csv' });
        let found = false;
        const sheetErrors: string[] = [];
        for (const name of workbook.SheetNames) {
          const rows = utils.sheet_to_json<string[]>(workbook.Sheets[name], {
            header: 1,
            raw: false,
            defval: '',
            dateNF: 'yyyy-mm-dd',
          });
          const result = parseStatementRows(rows, file.name);
          if (result.ok) {
            found = true;
            all.push(...result.transactions);
            skipped += result.skipped;
          } else sheetErrors.push(result.error);
        }
        if (!found) errors.push(sheetErrors[0] ?? `${file.name}: empty file.`);
      } else {
        errors.push(`${file.name}: choose CSV, XLSX or PDF.`);
      }
    } catch {
      errors.push(`${file.name}: could not be read.`);
    }
  }
  const transactions = dedupeTransactions(all).map((tx, index) => ({ ...tx, id: `t${index + 1}` }));
  return { transactions, skipped, errors };
}
