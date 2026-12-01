import type {
  AccountSource,
  Bill,
  BudgetData,
  DebtAccount,
  ConfirmedPlan,
  MonthlyCheckIn,
  LifeEvent,
  LifeEventKind,
  MonthlyIncome,
  OneOffEvent,
  PayCadence,
  PayPeriod,
  PersonIncome,
  PersonalExpense,
  PersonTransfer,
  PlanSettings,
  Recurrence,
  RecurrenceFrequency,
  ScheduleOverride,
  SetupReview,
} from '../types';
import { compareMonthlyIncome, defaultPlanSettings, monthlyRecurrence } from '../types';
import { getPaydays } from './paydays';
import { periodsFromMonthlySchedule } from './paySchedule';
import { parseISODate } from './recurrence';

export const BACKUP_VERSION = 12;
const APP_ID = 'budgetize-me';

export interface BackupFile {
  app: typeof APP_ID;
  version: number;
  exportedAt: string;
  data: BudgetData;
}

export function serializeBackup(data: BudgetData, now: Date = new Date()): string {
  const backup: BackupFile = {
    app: APP_ID,
    version: BACKUP_VERSION,
    exportedAt: now.toISOString(),
    data,
  };
  return JSON.stringify(backup, null, 2);
}

export type ParseBackupResult = { ok: true; data: BudgetData } | { ok: false; error: string };

function isCents(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function isOptionalCents(value: unknown): value is number | null | undefined {
  return value === undefined || value === null || isCents(value);
}

/** Cash balances may be negative (overdraft); amounts and payments may not. */
function isSignedCents(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value);
}

function isInteger(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

/** Interest rates are reference-only, so anything unparseable is simply dropped. */
function readBps(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
}

function readPaidFrom(value: unknown, fallback: AccountSource): AccountSource {
  return value === 'shared' || value === 'autopay' ? value : fallback;
}

function readId(obj: Record<string, unknown>): string {
  return typeof obj.id === 'string' && obj.id ? obj.id : crypto.randomUUID();
}

const FREQUENCIES: RecurrenceFrequency[] = ['monthly', 'weekly', 'biweekly', 'quarterly', 'annual'];

function isISODate(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function readISODate(value: unknown): string | null {
  return isISODate(value) ? value : null;
}

/** Backups written before frequencies existed have no recurrence fields; those items are monthly. */
function sanitizeRecurrence(obj: Record<string, unknown>, label: string): Recurrence | string {
  const raw = obj.frequency;
  if (raw === undefined || raw === null) return monthlyRecurrence();
  if (typeof raw !== 'string' || !FREQUENCIES.includes(raw as RecurrenceFrequency)) {
    return `${label} has an unknown frequency.`;
  }
  const frequency = raw as RecurrenceFrequency;
  const anchorISO = readISODate(obj.anchorISO);
  if (frequency !== 'monthly' && anchorISO === null) {
    return `${label} is ${frequency} but has no valid first-occurrence date.`;
  }
  const startISO = readISODate(obj.startISO);
  const endISO = readISODate(obj.endISO);
  if (startISO && endISO && endISO < startISO) {
    return `${label} ends before it starts.`;
  }
  return { frequency, anchorISO, startISO, endISO };
}

function sanitizeBill(raw: unknown, index: number): Bill | string {
  if (typeof raw !== 'object' || raw === null) return `Bill #${index + 1} is not an object.`;
  const obj = raw as Record<string, unknown>;
  const name = typeof obj.name === 'string' ? obj.name.trim() : '';
  if (!name) return `Bill #${index + 1} is missing a name.`;
  if (!isCents(obj.amountCents)) return `Bill "${name}" has an invalid amount.`;
  const dueDay = obj.dueDay;
  if (typeof dueDay !== 'number' || !Number.isInteger(dueDay) || dueDay < 1 || dueDay > 31) {
    return `Bill "${name}" has an invalid due day (must be 1-31).`;
  }
  const recurrence = sanitizeRecurrence(obj, `Bill "${name}"`);
  if (typeof recurrence === 'string') return recurrence;
  if (obj.isSubscription !== undefined && typeof obj.isSubscription !== 'boolean') {
    return `Bill "${name}" has an invalid subscription flag.`;
  }
  const category = readCategory(obj.category);
  if (category === undefined) return `Bill "${name}" has an invalid category.`;
  return {
    id: readId(obj),
    name,
    ...(obj.isSubscription === undefined ? {} : { isSubscription: obj.isSubscription }),
    ...(category === null ? {} : { category }),
    amountCents: obj.amountCents,
    dueDay,
    paidFrom: readPaidFrom(obj.paidFrom, 'shared'),
    ...recurrence,
  };
}

function sanitizeDebt(raw: unknown, index: number): DebtAccount | string {
  if (typeof raw !== 'object' || raw === null) return `Debt #${index + 1} is not an object.`;
  const obj = raw as Record<string, unknown>;
  const name = typeof obj.name === 'string' ? obj.name.trim() : '';
  if (!name) return `Debt #${index + 1} is missing a name.`;
  if (!isCents(obj.balanceCents)) return `Debt "${name}" has an invalid balance.`;
  if (!isCents(obj.minPaymentCents)) return `Debt "${name}" has an invalid minimum payment.`;
  const suggested = obj.suggestedPaymentCents ?? null;
  if (suggested !== null && !isCents(suggested)) {
    return `Debt "${name}" has an invalid suggested payment.`;
  }
  const dueDay = obj.dueDay;
  if (typeof dueDay !== 'number' || !Number.isInteger(dueDay) || dueDay < 1 || dueDay > 31) {
    return `Debt "${name}" has an invalid due day (must be 1-31).`;
  }
  const recurrence = sanitizeRecurrence(obj, `Debt "${name}"`);
  if (typeof recurrence === 'string') return recurrence;
  return {
    id: readId(obj),
    name,
    balanceCents: obj.balanceCents,
    minPaymentCents: obj.minPaymentCents,
    suggestedPaymentCents: suggested,
    hasPromotion: obj.hasPromotion === true,
    interestRateBps: readBps(obj.interestRateBps),
    promoEndISO: readISODate(obj.promoEndISO),
    postPromoRateBps: readBps(obj.postPromoRateBps),
    dueDay,
    paidFrom: readPaidFrom(obj.paidFrom, 'autopay'),
    ...recurrence,
  };
}

function sanitizeOverride(raw: unknown, index: number): ScheduleOverride | string {
  if (typeof raw !== 'object' || raw === null) return `Override #${index + 1} is not an object.`;
  const obj = raw as Record<string, unknown>;
  const label = `Override #${index + 1}`;
  if (obj.targetKind !== 'bill' && obj.targetKind !== 'debt') {
    return `${label} does not target a bill or debt.`;
  }
  if (typeof obj.targetId !== 'string' || !obj.targetId) return `${label} is missing its target.`;
  const fromISO = readISODate(obj.fromISO);
  const toISO = readISODate(obj.toISO);
  if (!fromISO || !toISO) return `${label} has an invalid date range.`;
  if (toISO < fromISO) return `${label} ends before it starts.`;
  if (obj.mode !== 'skip' && obj.mode !== 'amount') return `${label} has an unknown mode.`;
  const amountCents = obj.mode === 'amount' ? obj.amountCents : null;
  if (obj.mode === 'amount' && !isCents(amountCents)) {
    return `${label} has an invalid replacement amount.`;
  }
  return {
    id: readId(obj),
    targetKind: obj.targetKind,
    targetId: obj.targetId,
    fromISO,
    toISO,
    mode: obj.mode,
    amountCents: (amountCents as number | null) ?? null,
    note: typeof obj.note === 'string' ? obj.note.trim() : '',
  };
}

function sanitizeOneOff(raw: unknown, index: number): OneOffEvent | string {
  if (typeof raw !== 'object' || raw === null) return `One-time entry #${index + 1} is not an object.`;
  const obj = raw as Record<string, unknown>;
  const name = typeof obj.name === 'string' ? obj.name.trim() : '';
  if (!name) return `One-time entry #${index + 1} is missing a name.`;
  if (obj.kind !== 'expense' && obj.kind !== 'income') return `"${name}" must be an expense or income.`;
  if (!isCents(obj.amountCents)) return `"${name}" has an invalid amount.`;
  const dateISO = readISODate(obj.dateISO);
  if (!dateISO) return `"${name}" has an invalid date.`;
  const account = obj.account;
  if (account !== 'shared' && account !== 'autopay' && account !== 'personal') {
    return `"${name}" has an unknown account.`;
  }
  const personId = typeof obj.personId === 'string' && obj.personId ? obj.personId : null;
  if (account === 'personal' && personId === null) {
    return `"${name}" is a personal entry but names no person.`;
  }
  return {
    id: readId(obj),
    kind: obj.kind,
    name,
    amountCents: obj.amountCents,
    dateISO,
    account,
    personId: account === 'personal' ? personId : null,
    note: typeof obj.note === 'string' ? obj.note.trim() : '',
  };
}

function sanitizePersonalExpense(raw: unknown, index: number): PersonalExpense | string {
  const label = `Personal expense #${index + 1}`;
  if (typeof raw !== 'object' || raw === null) return `${label} is not an object.`;
  const obj = raw as Record<string, unknown>;
  const name = typeof obj.name === 'string' ? obj.name.trim() : '';
  if (!name) return `${label} is missing a name.`;
  if (!isCents(obj.amountCents)) return `${label} has an invalid amount.`;
  const validDate = (value: unknown): value is string => {
    if (!isISODate(value)) return false;
    const date = parseISODate(value);
    return date !== null && date.getFullYear() === Number(value.slice(0, 4))
      && date.getMonth() + 1 === Number(value.slice(5, 7)) && date.getDate() === Number(value.slice(8, 10));
  };
  if (!validDate(obj.dateISO)) return `${label} has an invalid date.`;
  const frequency = obj.frequency;
  if (frequency !== 'once' &&
      (typeof frequency !== 'string' || !FREQUENCIES.includes(frequency as RecurrenceFrequency))) {
    return `${label} has an unknown frequency.`;
  }
  const endISO = obj.endISO ?? null;
  if (endISO !== null && (!validDate(endISO) || endISO < obj.dateISO)) {
    return `${label} has an invalid end date.`;
  }
  const personId = obj.personId ?? null;
  if (personId !== null && (typeof personId !== 'string' || !personId)) {
    return `${label} has an invalid person.`;
  }
  return {
    id: readId(obj), name, amountCents: obj.amountCents, dateISO: obj.dateISO,
    frequency: frequency as PersonalExpense['frequency'], endISO, personId,
  };
}

function sanitizePerson(raw: unknown, index: number): PersonIncome | string {
  if (typeof raw !== 'object' || raw === null) return `Person #${index + 1} is not an object.`;
  const obj = raw as Record<string, unknown>;
  const name = typeof obj.name === 'string' ? obj.name.trim() : '';
  if (!name) return `Person #${index + 1} is missing a name.`;
  if (!isSignedCents(obj.personalBalanceCents)) return `"${name}" has an invalid personal balance.`;
  const payPeriods = sanitizePayPeriods(obj, name);
  if (typeof payPeriods === 'string') return payPeriods;
  // Earlier locks used monthly field names; preserve the entered number as a paycheck amount.
  const autopayLock = obj.autopayLockedPerPaycheckCents !== undefined
    ? obj.autopayLockedPerPaycheckCents : obj.autopayLockedMonthlyCents;
  const essentialsLock = obj.essentialsLockedPerPaycheckCents !== undefined
    ? obj.essentialsLockedPerPaycheckCents : obj.essentialsLockedMonthlyCents;
  if (!isOptionalCents(autopayLock) || !isOptionalCents(essentialsLock)) {
    return `"${name}" has an invalid per-paycheck contribution lock.`;
  }
  return {
    id: readId(obj),
    name,
    payPeriods,
    personalBalanceCents: obj.personalBalanceCents,
    ...(autopayLock === undefined ? {} : {
      autopayLockedPerPaycheckCents: autopayLock,
    }),
    ...(essentialsLock === undefined ? {} : {
      essentialsLockedPerPaycheckCents: essentialsLock,
    }),
  };
}

const CADENCES: PayCadence[] = ['weekly', 'biweekly', 'semimonthly', 'monthly'];

/** Version 10+ pay periods; older people carry a monthly schedule that is converted. */
function sanitizePayPeriods(obj: Record<string, unknown>, name: string): PayPeriod[] | string {
  if (obj.payPeriods === undefined || obj.payPeriods === null) {
    const schedule = sanitizeSchedule(obj, name);
    return typeof schedule === 'string' ? schedule : periodsFromMonthlySchedule(schedule);
  }
  if (!Array.isArray(obj.payPeriods)) return `"${name}" has an invalid pay schedule.`;
  const periods: PayPeriod[] = [];
  for (const raw of obj.payPeriods) {
    if (typeof raw !== 'object' || raw === null) return `"${name}" has an invalid pay period.`;
    const entry = raw as Record<string, unknown>;
    const cadence = entry.cadence as PayCadence;
    if (!CADENCES.includes(cadence)) return `"${name}" has a pay period with an invalid cadence.`;
    if (!isISODate(entry.anchorISO)) return `"${name}" has a pay period with an invalid start date.`;
    const endISO = readISODate(entry.endISO);
    if (endISO !== null && endISO < entry.anchorISO) {
      return `"${name}" has a pay period that ends before it starts.`;
    }
    if (!isCents(entry.perPaycheckCents)) return `"${name}" has a pay period with an invalid paycheck amount.`;
    const payDays = entry.payDays ?? [];
    if (!Array.isArray(payDays) || !payDays.every((d) => isInteger(d, 1, 31))) {
      return `"${name}" has a pay period with invalid pay days.`;
    }
    if ((cadence === 'semimonthly' || cadence === 'monthly') && payDays.length !== (cadence === 'monthly' ? 1 : 2)) {
      return `"${name}" has a pay period with the wrong number of pay days.`;
    }
    periods.push({
      id: readId(entry),
      label: typeof entry.label === 'string' ? entry.label.trim() : '',
      cadence,
      anchorISO: entry.anchorISO,
      endISO,
      payDays: [...(payDays as number[])].sort((a, b) => a - b),
      perPaycheckCents: entry.perPaycheckCents,
    });
  }
  return periods.sort((a, b) => a.anchorISO.localeCompare(b.anchorISO));
}

export const CATEGORY_PATTERN = /^[a-z][a-z0-9 &/-]{0,59}$/;

/** Null when absent; undefined when present but malformed. */
function readCategory(value: unknown): string | null | undefined {
  if (value === undefined || value === null || value === '') return null;
  return typeof value === 'string' && CATEGORY_PATTERN.test(value) ? value : undefined;
}

const LIFE_EVENT_KINDS: LifeEventKind[] = [
  'job_start', 'job_end', 'move', 'bill_start', 'bill_end', 'income_change', 'other',
];

function sanitizeLifeEvent(raw: unknown, index: number): LifeEvent | string {
  if (typeof raw !== 'object' || raw === null) return `Life event #${index + 1} is not an object.`;
  const obj = raw as Record<string, unknown>;
  if (!isISODate(obj.dateISO) || parseISODate(obj.dateISO) === null) {
    return `Life event #${index + 1} has an invalid date.`;
  }
  if (typeof obj.kind !== 'string' || !LIFE_EVENT_KINDS.includes(obj.kind as LifeEventKind)) {
    return `Life event #${index + 1} has an unknown kind.`;
  }
  const note = typeof obj.note === 'string' ? obj.note.trim() : '';
  if (!note || note.length > 500) return `Life event #${index + 1} needs a note of 1-500 characters.`;
  return {
    id: readId(obj),
    dateISO: obj.dateISO,
    kind: obj.kind as LifeEventKind,
    note,
    personId: typeof obj.personId === 'string' && obj.personId ? obj.personId : null,
  };
}

function sanitizeSetupReview(raw: unknown): SetupReview | null | string {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'object') return 'Backup has an invalid setup review.';
  const obj = raw as Record<string, unknown>;
  if (obj.state !== 'pending' && obj.state !== 'passed' && obj.state !== 'accepted') {
    return 'Backup has an invalid setup review state.';
  }
  if (!isISODate(obj.checkedISO) || !isCents(obj.driftCents)) return 'Backup has an invalid setup review.';
  return { state: obj.state, checkedISO: obj.checkedISO, driftCents: obj.driftCents };
}

function sanitizeCheckIn(raw: unknown, index: number): MonthlyCheckIn | string {
  if (typeof raw !== 'object' || raw === null) return `Check-in #${index + 1} is not an object.`;
  const obj = raw as Record<string, unknown>;
  if (!isISODate(obj.checkedISO) || parseISODate(obj.checkedISO) === null) {
    return `Check-in #${index + 1} has an invalid date.`;
  }
  const balanceFields = [
    'essentialsBalanceCents',
    'autopayBalanceCents',
    'forecastEssentialsBalanceCents',
    'forecastAutopayBalanceCents',
  ] as const;
  if (balanceFields.some((field) => !isSignedCents(obj[field]))) {
    return `Check-in #${index + 1} has an invalid account balance.`;
  }
  if (!isCents(obj.driftCents) || !Array.isArray(obj.people)) {
    return `Check-in #${index + 1} has invalid comparison data.`;
  }
  const people: MonthlyCheckIn['people'] = [];
  for (const rawPerson of obj.people) {
    if (typeof rawPerson !== 'object' || rawPerson === null) {
      return `Check-in #${index + 1} has an invalid person balance.`;
    }
    const person = rawPerson as Record<string, unknown>;
    if (typeof person.personId !== 'string' || !person.personId ||
      typeof person.personName !== 'string' || !person.personName.trim() ||
      !isSignedCents(person.actualBalanceCents) || !isSignedCents(person.forecastBalanceCents)) {
      return `Check-in #${index + 1} has an invalid person balance.`;
    }
    people.push({
      personId: person.personId,
      personName: person.personName.trim(),
      actualBalanceCents: person.actualBalanceCents,
      forecastBalanceCents: person.forecastBalanceCents,
    });
  }
  return {
    id: readId(obj),
    checkedISO: obj.checkedISO,
    essentialsBalanceCents: obj.essentialsBalanceCents as number,
    autopayBalanceCents: obj.autopayBalanceCents as number,
    forecastEssentialsBalanceCents: obj.forecastEssentialsBalanceCents as number,
    forecastAutopayBalanceCents: obj.forecastAutopayBalanceCents as number,
    people,
    driftCents: obj.driftCents,
  };
}

function sanitizePlanSettings(raw: unknown): PlanSettings | string {
  const defaults = defaultPlanSettings();
  if (raw === undefined || raw === null) return defaults;
  if (typeof raw !== 'object') return 'Backup has invalid plan settings.';
  const obj = raw as Record<string, unknown>;
  const read = (key: keyof PlanSettings) => obj[key] ?? defaults[key];
  const essentialsCushionCents = read('essentialsCushionCents');
  const autopayCushionCents = read('autopayCushionCents');
  const personalCushionCents = read('personalCushionCents');
  if (!isCents(essentialsCushionCents) || !isCents(autopayCushionCents) || !isCents(personalCushionCents)) {
    return 'Backup has an invalid cushion amount.';
  }
  const smoothing = read('smoothing');
  if (smoothing !== 'top-up' && smoothing !== 'raise') return 'Backup has an invalid plan smoothing setting.';
  return { essentialsCushionCents, autopayCushionCents, personalCushionCents, smoothing };
}

function sanitizeConfirmedPlan(raw: unknown, personIds: Set<string>): ConfirmedPlan | null | string {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'object') return 'Backup has an invalid confirmed plan.';
  const obj = raw as Record<string, unknown>;
  if (!isISODate(obj.confirmedISO)) return 'Backup has a confirmed plan with an invalid date.';
  if (obj.smoothing !== 'top-up' && obj.smoothing !== 'raise') return 'Backup has a confirmed plan with invalid smoothing.';
  if (!Array.isArray(obj.transfers)) return 'Backup has a confirmed plan with invalid transfers.';
  const transfers: PersonTransfer[] = [];
  for (const entry of obj.transfers) {
    if (typeof entry !== 'object' || entry === null) return 'Backup has a confirmed plan with invalid transfers.';
    const t = entry as Record<string, unknown>;
    if (typeof t.personId !== 'string' || !personIds.has(t.personId)) continue;
    if (!isCents(t.essentialsPerPaycheckCents) || !isCents(t.autopayPerPaycheckCents)) {
      return 'Backup has a confirmed plan with an invalid transfer amount.';
    }
    transfers.push({
      personId: t.personId,
      essentialsPerPaycheckCents: t.essentialsPerPaycheckCents,
      autopayPerPaycheckCents: t.autopayPerPaycheckCents,
    });
  }
  return { confirmedISO: obj.confirmedISO, smoothing: obj.smoothing, transfers };
}

function sanitizeSchedule(obj: Record<string, unknown>, name: string): MonthlyIncome[] | string {
  if (obj.schedule === undefined || obj.schedule === null) return legacySchedule(obj);
  if (!Array.isArray(obj.schedule)) return `"${name}" has an invalid pay schedule.`;
  const entries: MonthlyIncome[] = [];
  for (const raw of obj.schedule) {
    if (typeof raw !== 'object' || raw === null) return `"${name}" has an invalid pay schedule entry.`;
    const entry = raw as Record<string, unknown>;
    const { year, month, paycheckCount, perPaycheckCents } = entry;
    if (!isInteger(year, 1900, 2999)) return `"${name}" has a pay schedule entry with an invalid year.`;
    if (!isInteger(month, 0, 11)) return `"${name}" has a pay schedule entry with an invalid month.`;
    if (!isInteger(paycheckCount, 1, 6)) {
      return `"${name}" has a pay schedule entry with an invalid paycheck count.`;
    }
    if (!isCents(perPaycheckCents)) {
      return `"${name}" has a pay schedule entry with an invalid paycheck amount.`;
    }
    entries.push({
      year: year as number,
      month: month as number,
      paycheckCount: paycheckCount as number,
      perPaycheckCents: perPaycheckCents as number,
    });
  }
  return entries.sort(compareMonthlyIncome);
}

/**
 * People saved before per-month schedules existed carried a single fixed
 * paycheck split, which is spread over the current calendar year so their
 * projection keeps working after the upgrade.
 */
function legacySchedule(obj: Record<string, unknown>): MonthlyIncome[] {
  const personal = isCents(obj.personalPerPaycheckCents) ? obj.personalPerPaycheckCents : 0;
  const essentials = isCents(obj.essentialsPerPaycheckCents) ? obj.essentialsPerPaycheckCents : 0;
  const perPaycheckCents = personal + essentials;
  if (perPaycheckCents <= 0) return [];
  const year = new Date().getFullYear();
  return Array.from({ length: 12 }, (_, month) => ({
    year,
    month,
    paycheckCount: getPaydays(year, month).length,
    perPaycheckCents,
  }));
}

function sanitizeList<T>(
  raw: unknown,
  label: string,
  sanitize: (entry: unknown, index: number) => T | string,
): T[] | string {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) return `Backup has an invalid ${label} list.`;
  const items: T[] = [];
  for (const [index, entry] of raw.entries()) {
    const result = sanitize(entry, index);
    if (typeof result === 'string') return result;
    items.push(result);
  }
  return items;
}

/** Version 1 backups had a single weekly income and bills only. */
function migrateV1(dataObj: Record<string, unknown>, bills: Bill[]): ParseBackupResult {
  const weekly = dataObj.weeklyIncomeCents;
  if (!isCents(weekly)) {
    return { ok: false, error: 'Backup has an invalid weekly income value.' };
  }
  const people: PersonIncome[] =
    weekly > 0
      ? [
          {
            id: crypto.randomUUID(),
            name: 'Household',
            payPeriods: periodsFromMonthlySchedule(legacySchedule({ essentialsPerPaycheckCents: weekly })),
            personalBalanceCents: 0,
          },
        ]
      : [];
  return {
    ok: true,
    data: {
      people,
      bills,
      debts: [],
      overrides: [],
      oneOffs: [],
      essentialsBalanceCents: 0,
      autopayBalanceCents: 0,
      projectionStartISO: null,
      debtStrategy: 'suggested',
      planSettings: defaultPlanSettings(),
      confirmedPlan: null,
    },
  };
}

export function parseBackup(json: string): ParseBackupResult {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return { ok: false, error: 'That file is not valid JSON.' };
  }
  if (typeof raw !== 'object' || raw === null) {
    return { ok: false, error: 'Backup must be a JSON object.' };
  }
  const obj = raw as Record<string, unknown>;
  if (obj.app !== APP_ID) {
    return { ok: false, error: 'This file is not a Budgetize backup.' };
  }
  if (typeof obj.version !== 'number' || obj.version < 1 || obj.version > BACKUP_VERSION) {
    return { ok: false, error: `Unsupported backup version (expected 1-${BACKUP_VERSION}).` };
  }
  const data = obj.data;
  if (typeof data !== 'object' || data === null) {
    return { ok: false, error: 'Backup is missing its data section.' };
  }
  const dataObj = data as Record<string, unknown>;

  if (obj.version === 1) {
    const bills = sanitizeList(dataObj.bills ?? [], 'bills', sanitizeBill);
    if (typeof bills === 'string') return { ok: false, error: bills };
    return migrateV1(dataObj, bills);
  }

  return parseBudgetData(dataObj);
}

/** Validates a bare budget payload, such as one loaded from the server. */
export function parseBudgetData(raw: unknown): ParseBackupResult {
  if (typeof raw !== 'object' || raw === null) {
    return { ok: false, error: 'Budget data is missing.' };
  }
  const dataObj = raw as Record<string, unknown>;

  const bills = sanitizeList(dataObj.bills ?? [], 'bills', sanitizeBill);
  if (typeof bills === 'string') return { ok: false, error: bills };
  const debts = sanitizeList(dataObj.debts, 'debts', sanitizeDebt);
  if (typeof debts === 'string') return { ok: false, error: debts };
  const people = sanitizeList(dataObj.people, 'people', sanitizePerson);
  if (typeof people === 'string') return { ok: false, error: people };
  const overrides = sanitizeList(dataObj.overrides, 'overrides', sanitizeOverride);
  if (typeof overrides === 'string') return { ok: false, error: overrides };
  const oneOffs = sanitizeList(dataObj.oneOffs, 'one-time entries', sanitizeOneOff);
  if (typeof oneOffs === 'string') return { ok: false, error: oneOffs };
  const personalExpenses = sanitizeList(dataObj.personalExpenses, 'personal expenses', sanitizePersonalExpense);
  if (typeof personalExpenses === 'string') return { ok: false, error: personalExpenses };

  const billIds = new Set(bills.map((b) => b.id));
  const debtIds = new Set(debts.map((d) => d.id));
  const orphan = overrides.find((o) =>
    o.targetKind === 'bill' ? !billIds.has(o.targetId) : !debtIds.has(o.targetId),
  );
  if (orphan) {
    return { ok: false, error: `An override points at a ${orphan.targetKind} that no longer exists.` };
  }
  const personIds = new Set(people.map((p) => p.id));
  const strayEvent = [...oneOffs, ...personalExpenses].find((e) => e.personId !== null && !personIds.has(e.personId));
  if (strayEvent) {
    return { ok: false, error: `"${strayEvent.name}" points at a person who no longer exists.` };
  }
  const lifeEventList = sanitizeList(dataObj.lifeEvents, 'life events', sanitizeLifeEvent);
  if (typeof lifeEventList === 'string') return { ok: false, error: lifeEventList };
  // A removed person leaves the event as household-wide rather than failing the load.
  const lifeEvents = lifeEventList
    .map((event) => (event.personId && !personIds.has(event.personId) ? { ...event, personId: null } : event))
    .sort((a, b) => a.dateISO.localeCompare(b.dateISO));
  const setupReview = sanitizeSetupReview(dataObj.setupReview);
  if (typeof setupReview === 'string') return { ok: false, error: setupReview };
  const checkIns = sanitizeList(dataObj.checkIns ?? [], 'check-ins', sanitizeCheckIn);
  if (typeof checkIns === 'string') return { ok: false, error: checkIns };
  const actionAlertsEnabled = dataObj.actionAlertsEnabled ?? false;
  if (typeof actionAlertsEnabled !== 'boolean') return { ok: false, error: 'Backup has an invalid alert preference.' };
  const actionAlertsEnabledOnISO = dataObj.actionAlertsEnabledOnISO ?? null;
  if (actionAlertsEnabledOnISO !== null &&
    (!isISODate(actionAlertsEnabledOnISO) || parseISODate(actionAlertsEnabledOnISO) === null)) {
    return { ok: false, error: 'Backup has an invalid alert start date.' };
  }

  const essentialsBalanceCents = dataObj.essentialsBalanceCents ?? 0;
  if (!isSignedCents(essentialsBalanceCents)) {
    return { ok: false, error: 'Backup has an invalid essentials balance.' };
  }
  const autopayBalanceCents = dataObj.autopayBalanceCents ?? 0;
  if (!isSignedCents(autopayBalanceCents)) {
    return { ok: false, error: 'Backup has an invalid auto-pay balance.' };
  }
  const projectionStartISO = dataObj.projectionStartISO ?? null;
  if (projectionStartISO !== null && parseISODate(projectionStartISO as string) === null) {
    return { ok: false, error: 'Backup has an invalid projection start date.' };
  }
  const debtStrategy = dataObj.debtStrategy ?? 'suggested';
  if (debtStrategy !== 'suggested' && debtStrategy !== 'minimum') {
    return { ok: false, error: 'Backup has an invalid debt payment strategy.' };
  }
  const planSettings = sanitizePlanSettings(dataObj.planSettings);
  if (typeof planSettings === 'string') return { ok: false, error: planSettings };
  const confirmedPlan = sanitizeConfirmedPlan(dataObj.confirmedPlan, personIds);
  if (typeof confirmedPlan === 'string') return { ok: false, error: confirmedPlan };
  return {
    ok: true,
    data: {
      people,
      bills,
      debts,
      overrides,
      oneOffs,
      personalExpenses,
      essentialsBalanceCents,
      autopayBalanceCents,
      projectionStartISO: projectionStartISO as string | null,
      debtStrategy,
      planSettings,
      confirmedPlan,
      lifeEvents,
      setupReview,
      checkIns,
      actionAlertsEnabled,
      actionAlertsEnabledOnISO: actionAlertsEnabledOnISO as string | null,
    },
  };
}
