import type {
  Bill,
  BudgetData,
  ConfirmedPlan,
  DebtAccount,
  DebtPaymentStrategy,
  ImportedPerson,
  LifeEvent,
  MonthlyCheckIn,
  OneOffEvent,
  PersonalExpense,
  PersonIncome,
  PlanSettings,
  ScheduleOverride,
  SetupReview,
} from '../types';
import { emptyBudget } from '../types';
import { mergePayPeriods } from '../lib/paySchedule';
import type { BudgetOp } from '../../../utils/budgetAgentApi';
import { applyProposal } from '../lib/proposal';

export interface AppState {
  data: BudgetData;
  /** True when edits exist that have not been saved to the server yet. */
  dirty: boolean;
}

export interface ImportPayload {
  bills?: Bill[];
  debts?: DebtAccount[];
  people?: ImportedPerson[];
}

export type Action =
  | { type: 'add-bill'; bill: Bill }
  | { type: 'update-bill'; id: string; patch: Partial<Omit<Bill, 'id'>> }
  | { type: 'remove-bill'; id: string }
  | { type: 'add-debt'; debt: DebtAccount }
  | { type: 'update-debt'; id: string; patch: Partial<Omit<DebtAccount, 'id'>> }
  | { type: 'remove-debt'; id: string }
  | { type: 'add-person'; person: PersonIncome }
  | { type: 'update-person'; id: string; patch: Partial<Omit<PersonIncome, 'id'>> }
  | { type: 'update-people'; updates: { id: string; patch: Partial<Omit<PersonIncome, 'id'>> }[] }
  | { type: 'remove-person'; id: string }
  | { type: 'add-override'; override: ScheduleOverride }
  | { type: 'update-override'; id: string; patch: Partial<Omit<ScheduleOverride, 'id'>> }
  | { type: 'remove-override'; id: string }
  | { type: 'add-one-off'; event: OneOffEvent }
  | { type: 'update-one-off'; id: string; patch: Partial<Omit<OneOffEvent, 'id'>> }
  | { type: 'remove-one-off'; id: string }
  | { type: 'add-personal-expense'; expense: PersonalExpense }
  | { type: 'update-personal-expense'; id: string; patch: Partial<Omit<PersonalExpense, 'id'>> }
  | { type: 'remove-personal-expense'; id: string }
  /** Assistant-proposed changes the user reviewed and accepted; setup proposals also record their replay result. */
  | { type: 'apply-proposal'; ops: BudgetOp[]; setupReview?: SetupReview }
  | { type: 'add-life-events'; events: LifeEvent[] }
  | { type: 'update-life-event'; id: string; patch: Partial<Omit<LifeEvent, 'id'>> }
  | { type: 'remove-life-event'; id: string }
  | { type: 'set-setup-review'; review: SetupReview | null }
  | { type: 'record-monthly-check-in'; checkIn: MonthlyCheckIn }
  | { type: 'set-action-alerts'; enabled: boolean; enabledOnISO: string | null }
  | { type: 'set-essentials-balance'; cents: number }
  | { type: 'set-autopay-balance'; cents: number }
  | { type: 'set-projection-start'; iso: string | null }
  | { type: 'set-debt-strategy'; strategy: DebtPaymentStrategy }
  | { type: 'set-plan-settings'; patch: Partial<PlanSettings> }
  /** The only way the fixed transfers change; null reverts to the recommendation. */
  | { type: 'confirm-plan'; plan: ConfirmedPlan | null }
  | { type: 'import-data'; payload: ImportPayload }
  | { type: 'restore'; data: BudgetData }
  /** Data loaded from the server — already saved, so it starts clean. */
  | { type: 'hydrate'; data: BudgetData }
  | { type: 'mark-saved'; data: BudgetData };

export const initialState: AppState = { data: emptyBudget(), dirty: false };

/**
 * Imported people keep the id and balance of an existing person with the same
 * name. Pay periods from the sheet overwrite the dates they cover; dates the
 * sheet does not mention are left alone so hand-entered pay survives a re-import.
 */
function mergePeople(current: PersonIncome[], imported: ImportedPerson[]): PersonIncome[] {
  return imported.map((person) => {
    const existing = current.find((p) => p.name.toLowerCase() === person.name.toLowerCase());
    return {
      id: existing?.id ?? crypto.randomUUID(),
      name: person.name,
      payPeriods: mergePayPeriods(existing?.payPeriods ?? [], person.payPeriods),
      personalBalanceCents: existing?.personalBalanceCents ?? 0,
      ...(existing?.autopayLockedPerPaycheckCents === undefined ? {} : {
        autopayLockedPerPaycheckCents: existing.autopayLockedPerPaycheckCents,
      }),
      ...(existing?.essentialsLockedPerPaycheckCents === undefined ? {} : {
        essentialsLockedPerPaycheckCents: existing.essentialsLockedPerPaycheckCents,
      }),
    };
  });
}

/** Overrides are meaningless once their target is gone, so they are dropped with it. */
function withoutOverridesFor(
  overrides: ScheduleOverride[],
  targetKind: 'bill' | 'debt',
  targetId: string,
): ScheduleOverride[] {
  return overrides.filter((o) => !(o.targetKind === targetKind && o.targetId === targetId));
}

function sortEvents(events: LifeEvent[]): LifeEvent[] {
  return [...events].sort((a, b) => a.dateISO.localeCompare(b.dateISO));
}

export function budgetReducer(state: AppState, action: Action): AppState {
  switch (action.type) {
    case 'add-bill':
      return { data: { ...state.data, bills: [...state.data.bills, action.bill] }, dirty: true };
    case 'update-bill':
      return {
        data: {
          ...state.data,
          bills: state.data.bills.map((bill) =>
            bill.id === action.id ? { ...bill, ...action.patch } : bill,
          ),
        },
        dirty: true,
      };
    case 'remove-bill':
      return {
        data: {
          ...state.data,
          bills: state.data.bills.filter((bill) => bill.id !== action.id),
          overrides: withoutOverridesFor(state.data.overrides, 'bill', action.id),
        },
        dirty: true,
      };
    case 'add-debt':
      return { data: { ...state.data, debts: [...state.data.debts, action.debt] }, dirty: true };
    case 'update-debt':
      return {
        data: {
          ...state.data,
          debts: state.data.debts.map((debt) =>
            debt.id === action.id ? { ...debt, ...action.patch } : debt,
          ),
        },
        dirty: true,
      };
    case 'remove-debt':
      return {
        data: {
          ...state.data,
          debts: state.data.debts.filter((debt) => debt.id !== action.id),
          overrides: withoutOverridesFor(state.data.overrides, 'debt', action.id),
        },
        dirty: true,
      };
    case 'add-person':
      return { data: { ...state.data, people: [...state.data.people, action.person] }, dirty: true };
    case 'update-person':
      return {
        data: {
          ...state.data,
          people: state.data.people.map((person) =>
            person.id === action.id ? { ...person, ...action.patch } : person,
          ),
        },
        dirty: true,
      };
    case 'remove-person':
      return {
        data: {
          ...state.data,
          people: state.data.people.filter((p) => p.id !== action.id),
          oneOffs: state.data.oneOffs.filter((e) => e.personId !== action.id),
          personalExpenses: state.data.personalExpenses?.filter((e) => e.personId !== action.id),
          lifeEvents: state.data.lifeEvents?.map((e) => (e.personId === action.id ? { ...e, personId: null } : e)),
          confirmedPlan: state.data.confirmedPlan && {
            ...state.data.confirmedPlan,
            transfers: state.data.confirmedPlan.transfers.filter((t) => t.personId !== action.id),
          },
        },
        dirty: true,
      };
    case 'update-people':
      return {
        data: {
          ...state.data,
          people: state.data.people.map((person) => {
            const update = action.updates.find((item) => item.id === person.id);
            return update ? { ...person, ...update.patch } : person;
          }),
        },
        dirty: true,
      };
    case 'add-override':
      return {
        data: { ...state.data, overrides: [...state.data.overrides, action.override] },
        dirty: true,
      };
    case 'update-override':
      return {
        data: {
          ...state.data,
          overrides: state.data.overrides.map((o) =>
            o.id === action.id ? { ...o, ...action.patch } : o,
          ),
        },
        dirty: true,
      };
    case 'remove-override':
      return {
        data: { ...state.data, overrides: state.data.overrides.filter((o) => o.id !== action.id) },
        dirty: true,
      };
    case 'add-one-off':
      return {
        data: { ...state.data, oneOffs: [...state.data.oneOffs, action.event] },
        dirty: true,
      };
    case 'update-one-off':
      return {
        data: {
          ...state.data,
          oneOffs: state.data.oneOffs.map((e) =>
            e.id === action.id ? { ...e, ...action.patch } : e,
          ),
        },
        dirty: true,
      };
    case 'remove-one-off':
      return {
        data: { ...state.data, oneOffs: state.data.oneOffs.filter((e) => e.id !== action.id) },
        dirty: true,
      };
    case 'apply-proposal': {
      const data = applyProposal(state.data, action.ops);
      return { data: action.setupReview ? { ...data, setupReview: action.setupReview } : data, dirty: true };
    }
    case 'add-life-events':
      return {
        data: { ...state.data, lifeEvents: sortEvents([...(state.data.lifeEvents ?? []), ...action.events]) },
        dirty: true,
      };
    case 'update-life-event':
      return {
        data: { ...state.data, lifeEvents: sortEvents((state.data.lifeEvents ?? []).map((e) =>
          e.id === action.id ? { ...e, ...action.patch } : e)) },
        dirty: true,
      };
    case 'remove-life-event':
      return {
        data: { ...state.data, lifeEvents: (state.data.lifeEvents ?? []).filter((e) => e.id !== action.id) },
        dirty: true,
      };
    case 'set-setup-review':
      return { data: { ...state.data, setupReview: action.review }, dirty: true };
    case 'record-monthly-check-in':
      return {
        data: {
          ...state.data,
          essentialsBalanceCents: action.checkIn.essentialsBalanceCents,
          autopayBalanceCents: action.checkIn.autopayBalanceCents,
          people: state.data.people.map((person) => {
            const recorded = action.checkIn.people.find((entry) => entry.personId === person.id);
            return recorded ? { ...person, personalBalanceCents: recorded.actualBalanceCents } : person;
          }),
          projectionStartISO: action.checkIn.checkedISO,
          checkIns: [...(state.data.checkIns ?? []), action.checkIn].slice(-60),
        },
        dirty: true,
      };
    case 'set-action-alerts':
      return {
        data: {
          ...state.data,
          actionAlertsEnabled: action.enabled,
          actionAlertsEnabledOnISO: action.enabled ? (state.data.actionAlertsEnabledOnISO ?? action.enabledOnISO) : null,
        },
        dirty: true,
      };
    case 'add-personal-expense':
      return {
        data: { ...state.data, personalExpenses: [...(state.data.personalExpenses ?? []), action.expense] },
        dirty: true,
      };
    case 'update-personal-expense':
      return {
        data: { ...state.data, personalExpenses: (state.data.personalExpenses ?? []).map((e) =>
          e.id === action.id ? { ...e, ...action.patch } : e) },
        dirty: true,
      };
    case 'remove-personal-expense':
      return {
        data: { ...state.data, personalExpenses: (state.data.personalExpenses ?? []).filter((e) => e.id !== action.id) },
        dirty: true,
      };
    case 'set-essentials-balance':
      return { data: { ...state.data, essentialsBalanceCents: action.cents }, dirty: true };
    case 'set-autopay-balance':
      return { data: { ...state.data, autopayBalanceCents: action.cents }, dirty: true };
    case 'set-projection-start':
      return { data: { ...state.data, projectionStartISO: action.iso }, dirty: true };
    case 'set-debt-strategy':
      return { data: { ...state.data, debtStrategy: action.strategy }, dirty: true };
    case 'set-plan-settings':
      return { data: { ...state.data, planSettings: { ...state.data.planSettings, ...action.patch } }, dirty: true };
    case 'confirm-plan':
      return { data: { ...state.data, confirmedPlan: action.plan }, dirty: true };
    case 'import-data': {
      const bills = action.payload.bills
        ? [...action.payload.bills, ...state.data.bills.filter((bill) => bill.isSubscription)]
        : state.data.bills;
      const debts = action.payload.debts ?? state.data.debts;
      const people = action.payload.people
        ? mergePeople(state.data.people, action.payload.people)
        : state.data.people;
      const billIds = new Set(bills.map((b) => b.id));
      const debtIds = new Set(debts.map((d) => d.id));
      const personIds = new Set(people.map((p) => p.id));
      return {
        data: {
          ...state.data,
          bills,
          debts,
          people,
          overrides: state.data.overrides.filter((o) =>
            o.targetKind === 'bill' ? billIds.has(o.targetId) : debtIds.has(o.targetId),
          ),
          oneOffs: state.data.oneOffs.filter((e) => e.personId === null || personIds.has(e.personId)),
          personalExpenses: state.data.personalExpenses?.filter((e) => e.personId === null || personIds.has(e.personId)),
          lifeEvents: state.data.lifeEvents?.map((e) =>
            e.personId === null || personIds.has(e.personId) ? e : { ...e, personId: null }),
        },
        dirty: true,
      };
    }
    case 'restore':
      return { data: action.data, dirty: true };
    case 'hydrate':
      return { data: action.data, dirty: false };
    case 'mark-saved':
      // Edits made while the save was in flight must stay unsaved.
      return state.data === action.data ? { ...state, dirty: false } : state;
  }
}
