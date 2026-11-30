/**
 * Budget Assistant API Service
 * Calls the native .NET Budgetize workflow.
 *
 * The current in-memory budget and its projection are sent with every turn, so the
 * assistant sees unsaved edits and there is only ever one projection engine — this one.
 * The assistant never writes anything: it returns ops the user reviews and applies.
 */

import type { BudgetData } from "../pages/budgetize/types";
import type { Projection } from "../pages/budgetize/lib/projection";

import { authFetch } from "./authFetch";
import { z } from "zod";

const API_BASE_URL =
  import.meta.env.VITE_API_URL || "http://localhost:5050/api";

export interface AssistantMessage {
  role: "user" | "assistant";
  content: string;
}

const cents = z.number().int().min(-2147483648).max(2147483647);
/** Mirrors the native API's BudgetOp contract. */
const budgetOpSchema = z.strictObject({
  op: z.enum([
    "add_override",
    "remove_override",
    "add_one_off",
    "remove_one_off",
    "add_bill",
    "update_bill",
    "remove_bill",
    "update_debt",
    "update_person",
    "set_month_income",
    "set_balance",
    "add_pay_period",
    "end_pay_period",
  ]),
  rationale: z.string().min(1).max(1000),
  targetId: z.string().optional(),
  targetKind: z.enum(["bill", "debt"]).optional(),
  fromISO: z.iso.date().optional(),
  toISO: z.iso.date().optional(),
  dateISO: z.iso.date().optional(),
  mode: z.enum(["skip", "amount"]).optional(),
  name: z.string().min(1).max(200).optional(),
  amountCents: cents.optional(),
  dueDay: z.number().int().min(1).max(31).optional(),
  paidFrom: z.enum(["shared", "autopay"]).optional(),
  frequency: z
    .enum(["monthly", "weekly", "biweekly", "quarterly", "annual"])
    .optional(),
  anchorISO: z.iso.date().optional(),
  startISO: z.iso.date().optional(),
  endISO: z.iso.date().optional(),
  kind: z.enum(["expense", "income"]).optional(),
  account: z.enum(["shared", "autopay", "personal"]).optional(),
  personId: z.string().optional(),
  note: z.string().max(500).optional(),
  balanceTarget: z.enum(["essentials", "autopay", "personal"]).optional(),
  year: z.number().int().min(1900).max(2999).optional(),
  month: z.number().int().min(0).max(11).optional(),
  paycheckCount: z.number().int().min(1).max(6).optional(),
  perPaycheckCents: cents.nonnegative().optional(),
  category: z.string().regex(/^[a-z][a-z0-9 &/-]{0,59}$/).optional(),
  cadence: z.enum(["weekly", "biweekly", "semimonthly", "monthly"]).optional(),
  payDays: z.array(z.number().int().min(1).max(31)).max(2).optional(),
  periodId: z.string().optional(),
  confirmedConcurrent: z.boolean().optional(),
});
const proposalSchema = z.strictObject({
  summary: z.string().min(1).max(4000),
  ops: z.array(budgetOpSchema).min(1),
});
const capabilityGapSchema = z.strictObject({
  request: z.string().min(1).max(2000),
  reason: z.string().min(1).max(2000),
  suggestedFeature: z.string().min(1).max(120),
});
const responseSchema = z
  .strictObject({
    answer: z.string().min(1),
    intent: z.enum(["question", "change_request", "unsupported"]),
    proposal: proposalSchema.nullable(),
    capabilityGap: capabilityGapSchema.nullable(),
  })
  .refine((value) =>
    value.intent === "unsupported"
      ? value.proposal === null && value.capabilityGap !== null
      : value.capabilityGap === null &&
        (value.intent === "change_request" || value.proposal === null),
  );

export type BudgetOp = z.infer<typeof budgetOpSchema>;
export type BudgetProposal = z.infer<typeof proposalSchema>;
export type CapabilityGap = z.infer<typeof capabilityGapSchema>;

export type BudgetChatResult =
  | {
      status: "ok";
      answer: string;
      intent: string;
      proposal: BudgetProposal | null;
      capabilityGap: CapabilityGap | null;
    }
  | { status: "unauthorized" }
  | { status: "forbidden" }
  | { status: "unavailable"; message: string }
  | { status: "error"; message: string };

type Failure = Exclude<BudgetChatResult, { status: "ok" }>;

const NOT_CONFIGURED = "The assistant is not configured.";

async function failureFrom(response: Response): Promise<Failure> {
  if (response.status === 401) return { status: "unauthorized" };
  if (response.status === 403) return { status: "forbidden" };
  if (response.status === 503) return { status: "unavailable", message: NOT_CONFIGURED };
  const problem: unknown = await response.json().catch(() => null);
  const message =
    typeof problem === "object" &&
    problem !== null &&
    "detail" in problem &&
    typeof problem.detail === "string"
      ? problem.detail
      : "The assistant could not respond. Your budget is unchanged; try again.";
  return { status: "error", message };
}

const unreachable: Failure = {
  status: "error",
  message: "The assistant could not be reached. Your budget is unchanged; try again.",
};
const invalid: Failure = {
  status: "error",
  message: "The assistant returned an invalid response. Your budget is unchanged; try again.",
};

async function post<T>(path: string, body: unknown, schema: z.ZodType<T>): Promise<{ status: "ok"; value: T } | Failure> {
  try {
    const response = await authFetch(`${API_BASE_URL}/budget/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!response.ok) return await failureFrom(response);
    const parsed = schema.safeParse(await response.json().catch(() => undefined));
    return parsed.success ? { status: "ok", value: parsed.data } : invalid;
  } catch {
    return unreachable;
  }
}

export async function budgetChat(
  question: string,
  history: AssistantMessage[],
  budget: BudgetData,
  projection: Projection,
  strategy: "suggested" | "minimum",
  today: string,
): Promise<BudgetChatResult> {
  const result = await post(
    "chat",
    { question, history: history.slice(-6), budget, projection, today, strategy },
    responseSchema,
  );
  return result.status === "ok" ? { status: "ok", ...result.value } : result;
}

const lifeEventKind = z.enum(["job_start", "job_end", "move", "bill_start", "bill_end", "income_change", "other"]);
const timelineSchema = z.strictObject({
  events: z.array(
    z.strictObject({
      dateISO: z.iso.date(),
      kind: lifeEventKind,
      note: z.string().min(1).max(500),
      personId: z.string().nullable(),
    }),
  ),
  dropped: z.array(z.string()),
});
export type LifeEventDraft = z.infer<typeof timelineSchema>["events"][number];

/** Turns free-text notes into dated life-event drafts. Nothing is saved until the user adds them. */
export function budgetTimeline(notes: string, budget: BudgetData, today: string) {
  return post("timeline", { notes, budget, today }, timelineSchema);
}

/** Redacted, code-computed series summary — the only statement content sent to the AI. */
export interface SeriesSummary {
  id: string;
  merchant: string;
  direction: "debit" | "credit";
  cadence: "weekly" | "biweekly" | "semimonthly" | "monthly" | "quarterly" | "annual" | "irregular";
  typicalCents: number;
  firstISO: string;
  lastISO: string;
  count: number;
  status: "active" | "ended" | "uncertain";
  amountChanges: { fromISO: string; cents: number }[];
}

const seriesLabelSchema = z.strictObject({
  seriesId: z.string(),
  kind: z.enum(["bill", "subscription", "income", "transfer", "ignore"]),
  label: z.string().min(1).max(200),
  category: z.string().nullable(),
  personId: z.string().nullable(),
  employer: z.string().nullable(),
  matchBillId: z.string().nullable(),
  matchPayPeriodId: z.string().nullable(),
  lifeEventId: z.string().nullable(),
  note: z.string().max(500),
});
const labelResultSchema = z.strictObject({
  labels: z.array(seriesLabelSchema),
  dropped: z.array(z.string()),
});
export type SeriesLabel = z.infer<typeof seriesLabelSchema>;

export function labelSeries(series: SeriesSummary[], budget: BudgetData, today: string) {
  return post("statements/label", { series, budget, today }, labelResultSchema);
}

const checkSchema = z.strictObject({
  proposal: proposalSchema.nullable(),
  dropped: z.array(z.string()),
});

/** Deterministic server check of a user-built proposal; no AI call. */
export function validateProposal(proposal: BudgetProposal, budget: BudgetData) {
  return post("proposal/validate", { proposal, budget }, checkSchema);
}

/** Failure is reported alongside the gap without discarding the assistant's answer. */
export async function reportCapabilityGap(
  gap: CapabilityGap,
): Promise<boolean> {
  try {
    const response = await authFetch(`${API_BASE_URL}/budget/gaps`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        request: gap.request,
        reason: gap.reason,
        suggestedFeature: gap.suggestedFeature,
      }),
    });
    return response.ok;
  } catch {
    return false;
  }
}
