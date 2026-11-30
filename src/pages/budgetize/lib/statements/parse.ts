/**
 * Deterministic statement parsing. Tables (CSV/XLSX) are read by column
 * header; PDF text is a fallback read line by line. Amounts are signed whole
 * cents: negative leaves the account, positive arrives.
 */

export interface StatementTransaction {
  id: string;
  dateISO: string;
  description: string;
  amountCents: number;
  /** File name the row came from; never sent to the assistant. */
  source: string;
}

export type ParseResult =
  | { ok: true; transactions: StatementTransaction[]; skipped: number }
  | { ok: false; error: string };

const HEADER_SCAN_ROWS = 20;

/** Accepts yyyy-mm-dd, m/d/yyyy, m/d/yy and m-d-yyyy. */
export function parseStatementDate(raw: string): string | null {
  const text = raw.trim();
  let year: number;
  let month: number;
  let day: number;
  let match = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(text);
  if (match) {
    [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  } else {
    match = /^(\d{1,2})[/-](\d{1,2})[/-](\d{2}|\d{4})\b/.exec(text);
    if (!match) return null;
    [month, day, year] = [Number(match[1]), Number(match[2]), Number(match[3])];
    if (year < 100) year += 2000;
  }
  return isoFromParts(year, month, day);
}

function isoFromParts(year: number, month: number, day: number): string | null {
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Exact string-to-cents conversion with no floating point. Handles $, commas,
 * leading or trailing minus, parentheses and CR/DR suffixes.
 */
export function parseCents(raw: string): number | null {
  let text = raw.trim().replace(/[$\s,]/g, '');
  if (!text) return null;
  let negative = false;
  if (/^\(.*\)$/.test(text)) {
    negative = true;
    text = text.slice(1, -1);
  }
  if (/dr$/i.test(text)) {
    negative = true;
    text = text.slice(0, -2);
  } else if (/cr$/i.test(text)) {
    text = text.slice(0, -2);
  }
  if (text.startsWith('-')) {
    negative = !negative;
    text = text.slice(1);
  } else if (text.endsWith('-')) {
    negative = !negative;
    text = text.slice(0, -1);
  } else if (text.startsWith('+')) {
    text = text.slice(1);
  }
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(text);
  if (!match) return null;
  const cents = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  if (!Number.isSafeInteger(cents) || cents > 2_147_483_647) return null;
  return negative ? -cents : cents;
}

interface Columns {
  date: number;
  description: number;
  amount: number | null;
  debit: number | null;
  credit: number | null;
  type: number | null;
}

function findColumn(cells: string[], patterns: RegExp[], exclude: number[] = []): number | null {
  for (const pattern of patterns) {
    const index = cells.findIndex((cell, i) => !exclude.includes(i) && pattern.test(cell));
    if (index >= 0) return index;
  }
  return null;
}

function detectColumns(row: string[]): Columns | null {
  const cells = row.map((cell) => String(cell ?? '').trim().toLowerCase());
  const date = findColumn(cells, [/^(transaction |trans\.? |posted |posting )?date$/, /date/]);
  if (date === null) return null;
  const description = findColumn(
    cells,
    [/^description$/, /description|payee|merchant|details|memo|^name$|narrative/],
    [date],
  );
  if (description === null) return null;
  const taken = [date, description];
  const amount = findColumn(cells, [/^amount$/, /amount/], taken);
  const debit = findColumn(cells, [/debit|withdrawal|charge|money out|paid out/], taken);
  const credit = findColumn(cells, [/credit|deposit|money in|paid in/], taken);
  const type = findColumn(
    cells,
    [/^(transaction )?type$/, /debit\/credit|dr\/cr/],
    [...taken, amount ?? -1, debit ?? -1, credit ?? -1],
  );
  if (amount === null && (debit === null || credit === null)) return null;
  return { date, description, amount, debit, credit, type };
}

function signedAmount(row: string[], columns: Columns): number | null {
  const cell = (index: number | null) => (index === null ? '' : String(row[index] ?? '').trim());
  if (columns.debit !== null && columns.credit !== null && (cell(columns.debit) || cell(columns.credit))) {
    const debit = cell(columns.debit) ? parseCents(cell(columns.debit)) : 0;
    const credit = cell(columns.credit) ? parseCents(cell(columns.credit)) : 0;
    if (debit === null || credit === null) return null;
    return Math.abs(credit) - Math.abs(debit);
  }
  const amount = parseCents(cell(columns.amount));
  if (amount === null) return null;
  const type = cell(columns.type).toLowerCase();
  if (/^(debit|dr|withdrawal)/.test(type)) return -Math.abs(amount);
  if (/^(credit|cr|deposit)/.test(type)) return Math.abs(amount);
  return amount;
}

/** Reads a statement table. The header row is found within the first rows; text above it is ignored. */
export function parseStatementRows(rows: string[][], source: string): ParseResult {
  let columns: Columns | null = null;
  let headerIndex = -1;
  for (let i = 0; i < Math.min(rows.length, HEADER_SCAN_ROWS); i++) {
    columns = detectColumns(rows[i]);
    if (columns) {
      headerIndex = i;
      break;
    }
  }
  if (!columns) {
    return { ok: false, error: `${source}: no date, description and amount columns found.` };
  }
  const transactions: StatementTransaction[] = [];
  let skipped = 0;
  for (const row of rows.slice(headerIndex + 1)) {
    if (row.every((cell) => !String(cell ?? '').trim())) continue;
    const dateISO = parseStatementDate(String(row[columns.date] ?? ''));
    const description = String(row[columns.description] ?? '').trim();
    const amountCents = signedAmount(row, columns);
    if (!dateISO || !description || amountCents === null || amountCents === 0) {
      skipped++;
      continue;
    }
    transactions.push({ id: `${source}#${transactions.length}`, dateISO, description, amountCents, source });
  }
  return { ok: true, transactions, skipped };
}

const AMOUNT = String.raw`\(?-?\$?\d{1,3}(?:,\d{3})*\.\d{2}\)?-?(?:\s?(?:CR|DR))?`;
const LINE = new RegExp(
  String.raw`^(\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?)\s+(.+?)\s+(${AMOUNT})(?:\s+(${AMOUNT}))?$`,
  'i',
);
const CREDIT_SECTION = /deposits|credits|additions|money in/i;
const DEBIT_SECTION = /withdrawals|debits|subtractions|payments|purchases|checks paid|money out|fees/i;

/**
 * Best-effort PDF fallback. Lines look like "01/05 DESCRIPTION 1,234.56
 * [balance]". Unsigned amounts take their sign from the nearest section
 * heading (deposits vs withdrawals); without one they count as withdrawals.
 * Dates without a year use `statementYear`, stepping back a year when the
 * month is after `statementEndMonth` (a December line on a January statement).
 */
export function parseStatementLines(
  lines: string[],
  source: string,
  statementYear: number,
  statementEndMonth = 12,
): ParseResult {
  const transactions: StatementTransaction[] = [];
  let skipped = 0;
  let section: 'credit' | 'debit' | null = null;
  for (const raw of lines) {
    const line = raw.replace(/\s+/g, ' ').trim();
    if (!line) continue;
    const match = LINE.exec(line);
    if (!match) {
      if (line.length < 60 && !/\d\.\d{2}/.test(line)) {
        if (CREDIT_SECTION.test(line)) section = 'credit';
        else if (DEBIT_SECTION.test(line)) section = 'debit';
      }
      continue;
    }
    const [, datePart, description, amountPart] = match;
    let dateISO = parseStatementDate(datePart);
    if (!dateISO) {
      const short = /^(\d{1,2})[/-](\d{1,2})$/.exec(datePart);
      if (short) {
        const month = Number(short[1]);
        dateISO = isoFromParts(month > statementEndMonth ? statementYear - 1 : statementYear, month, Number(short[2]));
      }
    }
    const cents = parseCents(amountPart);
    if (!dateISO || cents === null || cents === 0) {
      skipped++;
      continue;
    }
    const amount = amountPart.trim();
    const amountCents = /cr$/i.test(amount)
      ? Math.abs(cents)
      : /[-(]|dr$/i.test(amount)
        ? -Math.abs(cents)
        : section === 'credit' ? Math.abs(cents) : -Math.abs(cents);
    transactions.push({ id: `${source}#${transactions.length}`, dateISO, description: description.trim(), amountCents, source });
  }
  if (!transactions.length) {
    return { ok: false, error: `${source}: no transactions found. Scanned PDFs are not supported; export CSV instead.` };
  }
  return { ok: true, transactions, skipped };
}

/**
 * Drops rows repeated across files (overlapping downloads). Repeats within one
 * file are kept: two identical charges on one statement are real.
 */
export function dedupeTransactions(transactions: StatementTransaction[]): StatementTransaction[] {
  const seen = new Map<string, number>();
  const bySource = new Map<string, StatementTransaction[]>();
  for (const tx of transactions) bySource.set(tx.source, [...(bySource.get(tx.source) ?? []), tx]);
  const result: StatementTransaction[] = [];
  for (const rows of bySource.values()) {
    const counts = new Map<string, number>();
    for (const tx of rows) {
      const key = `${tx.dateISO}|${tx.amountCents}|${tx.description.toLowerCase()}`;
      const occurrence = (counts.get(key) ?? 0) + 1;
      counts.set(key, occurrence);
      if ((seen.get(key) ?? 0) >= occurrence) continue;
      seen.set(key, occurrence);
      result.push(tx);
    }
  }
  return result.sort((a, b) => a.dateISO.localeCompare(b.dateISO) || a.id.localeCompare(b.id));
}
