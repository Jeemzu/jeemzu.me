/** Which checking account a bill or debt payment is drafted from. */
export type AccountSource = 'shared' | 'autopay';

export type RecurrenceFrequency = 'monthly' | 'weekly' | 'biweekly' | 'quarterly' | 'annual';

/**
 * Recurrence shared by bills and debts. `anchorISO` is the first occurrence and
 * is required for every frequency except monthly; `startISO`/`endISO` bound the
 * span the item is active at all (inclusive, null means unbounded).
 */
export interface Recurrence {
  frequency: RecurrenceFrequency;
  anchorISO: string | null;
  startISO: string | null;
  endISO: string | null;
}

export interface Bill extends Recurrence {
  id: string;
  name: string;
  /** Display in the Subscriptions section; omitted on older bills. Billing behavior is unchanged. */
  isSubscription?: boolean;
  /** Lowercase grouping like "rent" or "internet"; only one bill per category may be active at once unless confirmed. */
  category?: string | null;
  amountCents: number;
  /** Calendar day 1-31; days beyond a month's end land on its last day. Ignored for weekly and biweekly. */
  dueDay: number;
  paidFrom: AccountSource;
}

/**
 * Legacy month of gross pay (pre-v10 budgets and workbook imports). Converted
 * to pay periods on load; never stored on a person anymore.
 */
export interface MonthlyIncome {
  year: number;
  /** 0-based month index. */
  month: number;
  paycheckCount: number;
  perPaycheckCents: number;
}

export type PayCadence = 'weekly' | 'biweekly' | 'semimonthly' | 'monthly';

/**
 * A stretch of steady pay from one source. Dates no period covers have unknown
 * income, not zero. When periods overlap, the one with the latest `anchorISO`
 * wins, so a new job supersedes an open-ended old one.
 */
export interface PayPeriod {
  id: string;
  /** Employer or source; may be empty. */
  label: string;
  cadence: PayCadence;
  /** First payday; weekly and biweekly stride from it. */
  anchorISO: string;
  /** Inclusive last day of the period; null is open-ended. */
  endISO: string | null;
  /** Semimonthly: two days of month; monthly: one. 31 means month end. Weekend paydays move to the prior Friday. */
  payDays: number[];
  /** Gross deposit landing each payday. */
  perPaycheckCents: number;
}

export interface PersonIncome {
  id: string;
  name: string;
  payPeriods: PayPeriod[];
  /** Current personal checking balance — the projection starting point. */
  personalBalanceCents: number;
  /** Null/omitted means proportional funding; zero is a locked $0 contribution. */
  autopayLockedPerPaycheckCents?: number | null;
  essentialsLockedPerPaycheckCents?: number | null;
}

export interface DebtAccount extends Recurrence {
  id: string;
  name: string;
  balanceCents: number;
  minPaymentCents: number;
  /** Promo payoff amount (balance ÷ months left); null when the sheet has none. */
  suggestedPaymentCents: number | null;
  hasPromotion: boolean;
  /** Used only to rank payoff priority — no interest is projected. */
  interestRateBps: number | null;
  promoEndISO: string | null;
  postPromoRateBps: number | null;
  /** Calendar day 1-31; days beyond a month's end land on its last day. Ignored for weekly and biweekly. */
  dueDay: number;
  paidFrom: AccountSource;
}

/**
 * A temporary change to one bill or debt over an inclusive date range — either
 * skipping it entirely or charging a different amount. Leaves the underlying
 * item untouched so it resumes on its own once the range ends.
 */
export interface ScheduleOverride {
  id: string;
  targetKind: 'bill' | 'debt';
  targetId: string;
  /** Inclusive ISO date range (yyyy-mm-dd) the override covers. */
  fromISO: string;
  toISO: string;
  mode: 'skip' | 'amount';
  /** Replacement amount; null when mode is 'skip'. */
  amountCents: number | null;
  /** Free-text reason, shown in the UI and used by the assistant. */
  note: string;
}

/** Which account a one-off lands in. 'personal' requires a `personId`. */
export type OneOffAccount = AccountSource | 'personal';

/** A single dated expense or deposit that does not repeat. */
export interface OneOffEvent {
  id: string;
  kind: 'expense' | 'income';
  name: string;
  amountCents: number;
  dateISO: string;
  account: OneOffAccount;
  /** Required when account is 'personal'; null otherwise. */
  personId: string | null;
  note: string;
}

export interface PersonalExpense {
  id: string;
  name: string;
  amountCents: number;
  /** First charge date; recurring calendar payments keep this day, clamped in short months. */
  dateISO: string;
  frequency: 'once' | RecurrenceFrequency;
  endISO: string | null;
  /** Null splits the expense proportionally across everyone's personal accounts. */
  personId: string | null;
}

export interface BudgetData {
  people: PersonIncome[];
  bills: Bill[];
  debts: DebtAccount[];
  overrides: ScheduleOverride[];
  oneOffs: OneOffEvent[];
  /** Absent in budgets saved before personal planning. */
  personalExpenses?: PersonalExpense[];
  /** Current shared essentials account balance — the projection starting point. */
  essentialsBalanceCents: number;
  /** Current auto-pay account balance — the projection starting point. */
  autopayBalanceCents: number;
  /** yyyy-mm-dd the balances are as of and projections start from; null means today. */
  projectionStartISO: string | null;
  debtStrategy: DebtPaymentStrategy;
  planSettings: PlanSettings;
  /** Transfers actually set up at the bank; null until the user confirms a plan. */
  confirmedPlan: ConfirmedPlan | null;
  /** Dated life changes that explain statement history. Absent in older budgets. */
  lifeEvents?: LifeEvent[];
  /** Outcome of the last statement history replay; null when setup never came from statements. */
  setupReview?: SetupReview | null;
  /** Saved monthly actual-vs-forecast balance checks. */
  checkIns?: MonthlyCheckIn[];
  /** Action-only email alerts; disabled until explicitly enabled. */
  actionAlertsEnabled?: boolean;
  actionAlertsEnabledOnISO?: string | null;
}

export type LifeEventKind =
  | 'job_start'
  | 'job_end'
  | 'move'
  | 'bill_start'
  | 'bill_end'
  | 'income_change'
  | 'other';

export interface LifeEvent {
  id: string;
  dateISO: string;
  kind: LifeEventKind;
  note: string;
  personId: string | null;
}

/**
 * 'pending' means the replayed setup missed recent statements and the user has
 * not accepted the difference yet; the fixed plan is not trusted until it is
 * 'passed' or 'accepted'.
 */
export interface SetupReview {
  state: 'pending' | 'passed' | 'accepted';
  checkedISO: string;
  driftCents: number;
}

export interface CheckInPersonBalance {
  personId: string;
  personName: string;
  actualBalanceCents: number;
  forecastBalanceCents: number;
}

export interface MonthlyCheckIn {
  id: string;
  checkedISO: string;
  essentialsBalanceCents: number;
  autopayBalanceCents: number;
  forecastEssentialsBalanceCents: number;
  forecastAutopayBalanceCents: number;
  people: CheckInPersonBalance[];
  driftCents: number;
}

/**
 * 'top-up': smallest steady transfer that covers a year of charges, plus a
 * one-time deposit before the tightest stretch. 'raise': larger steady transfer
 * with no top-up beyond what is due before the first payday.
 */
export type PlanSmoothing = 'top-up' | 'raise';

export interface PlanSettings {
  /** Floor the plan keeps each account above. */
  essentialsCushionCents: number;
  autopayCushionCents: number;
  personalCushionCents: number;
  smoothing: PlanSmoothing;
}

export interface PersonTransfer {
  personId: string;
  essentialsPerPaycheckCents: number;
  autopayPerPaycheckCents: number;
}

export interface ConfirmedPlan {
  confirmedISO: string;
  smoothing: PlanSmoothing;
  transfers: PersonTransfer[];
}

export const DEFAULT_CUSHION_CENTS = 25_000;

export function defaultPlanSettings(): PlanSettings {
  return {
    essentialsCushionCents: DEFAULT_CUSHION_CENTS,
    autopayCushionCents: DEFAULT_CUSHION_CENTS,
    personalCushionCents: DEFAULT_CUSHION_CENTS,
    smoothing: 'top-up',
  };
}

export interface MonthRef {
  year: number;
  /** 0-based month index. */
  month: number;
}

/** Person data as it comes from a workbook import (no id or balance yet). */
export interface ImportedPerson {
  name: string;
  payPeriods: PayPeriod[];
}

/** Which debt payment amount budgeting math should use. */
export type DebtPaymentStrategy = 'suggested' | 'minimum';

/** Monthly amount budgeted for a debt: promo payoff when active (suggested strategy), else the minimum. */
export function plannedDebtPaymentCents(
  debt: DebtAccount,
  strategy: DebtPaymentStrategy = 'suggested',
): number {
  if (strategy === 'minimum') return debt.minPaymentCents;
  return debt.hasPromotion && debt.suggestedPaymentCents !== null
    ? debt.suggestedPaymentCents
    : debt.minPaymentCents;
}

export function compareMonthlyIncome(a: MonthlyIncome, b: MonthlyIncome): number {
  return a.year - b.year || a.month - b.month;
}

export function emptyBudget(): BudgetData {
  return {
    people: [],
    bills: [],
    debts: [],
    overrides: [],
    oneOffs: [],
    personalExpenses: [],
    essentialsBalanceCents: 0,
    autopayBalanceCents: 0,
    projectionStartISO: null,
    debtStrategy: 'suggested',
    planSettings: defaultPlanSettings(),
    confirmedPlan: null,
    lifeEvents: [],
    setupReview: null,
    checkIns: [],
    actionAlertsEnabled: false,
    actionAlertsEnabledOnISO: null,
  };
}

/** Recurrence defaults for items created before frequencies existed. */
export function monthlyRecurrence(): Recurrence {
  return { frequency: 'monthly', anchorISO: null, startISO: null, endISO: null };
}
