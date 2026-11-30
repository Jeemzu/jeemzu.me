import { afterEach, describe, expect, it, vi } from "vitest";
import { budgetChat, labelSeries, reportCapabilityGap, validateProposal } from "./budgetAgentApi";
import { authFetch } from "./authFetch";
import { emptyBudget } from "../pages/budgetize/types";
import { computeProjection } from "../pages/budgetize/lib/projection";

vi.mock("./authFetch", () => ({ authFetch: vi.fn() }));
afterEach(() => vi.resetAllMocks());

const budget = emptyBudget();
const projection = computeProjection(
  budget,
  new Date(2026, 9, 1),
  8,
  "suggested",
);
const call = () =>
  budgetChat("Pause rent.", [], budget, projection, "suggested", "2026-10-01");

describe("native Budgetize API", () => {
  it("sends unsaved data, authoritative forecast and only the last six turns", async () => {
    const body = {
      answer: "Review your changes.",
      intent: "change_request",
      proposal: {
        summary: "Update balance.",
        ops: [
          {
            op: "set_balance",
            rationale: "You requested this.",
            balanceTarget: "essentials",
            amountCents: -1234,
          },
        ],
      },
      capabilityGap: null,
    };
    vi.mocked(authFetch).mockResolvedValue(new Response(JSON.stringify(body)));
    const history = Array.from({ length: 42 }, (_, index) => ({
      role: "user" as const,
      content: `Turn ${index}`,
    }));
    const result = await budgetChat(
      "Pause rent.",
      history,
      budget,
      projection,
      "suggested",
      "2026-10-01",
    );
    expect(result).toEqual({ status: "ok", ...body });
    expect(authFetch).toHaveBeenCalledWith(
      expect.stringContaining("/budget/chat"),
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          question: "Pause rent.",
          history: history.slice(-6),
          budget,
          projection,
          today: "2026-10-01",
          strategy: "suggested",
        }),
      }),
    );
  });

  it.each([
    [401, "unauthorized"],
    [403, "forbidden"],
  ])("distinguishes HTTP %i", async (status, expected) => {
    vi.mocked(authFetch).mockResolvedValue(new Response("", { status }));
    expect(await call()).toEqual({ status: expected });
  });
  it.each([400, 502, 504])(
    "surfaces API problem details for HTTP %i",
    async (status) => {
      vi.mocked(authFetch).mockResolvedValue(
        new Response(JSON.stringify({ detail: "Your budget is unchanged." }), {
          status,
        }),
      );
      expect(await call()).toEqual({
        status: "error",
        message: "Your budget is unchanged.",
      });
    },
  );
  it("reports a missing assistant key as not configured without leaking details", async () => {
    vi.mocked(authFetch).mockResolvedValue(
      new Response(JSON.stringify({ detail: "Set BudgetAssistant:OpenAIApiKey." }), {
        status: 503,
      }),
    );
    expect(await call()).toEqual({
      status: "unavailable",
      message: "The assistant is not configured.",
    });
  });
  it("accepts large proposals and the new pay-period operations", async () => {
    const ops = Array.from({ length: 30 }, (_, index) => ({
      op: "end_pay_period",
      rationale: "Job ended.",
      targetId: "p",
      periodId: `pay-${index}`,
      endISO: "2026-10-01",
    }));
    const body = { answer: "Review.", intent: "change_request", proposal: { summary: "End.", ops }, capabilityGap: null };
    vi.mocked(authFetch).mockResolvedValue(new Response(JSON.stringify(body)));
    expect(await call()).toMatchObject({ status: "ok" });
  });
  it("validates proposals and labels through their endpoints", async () => {
    vi.mocked(authFetch).mockResolvedValue(new Response(JSON.stringify({ proposal: null, dropped: ["conflict"] })));
    expect(await validateProposal({ summary: "x", ops: [{ op: "remove_bill", rationale: "r", targetId: "b" }] }, budget))
      .toEqual({ status: "ok", value: { proposal: null, dropped: ["conflict"] } });
    expect(authFetch).toHaveBeenLastCalledWith(expect.stringContaining("/budget/proposal/validate"), expect.anything());
    vi.mocked(authFetch).mockResolvedValue(new Response(JSON.stringify({ labels: [{ seriesId: "s" }], dropped: [] })));
    expect(await labelSeries([], budget, "2026-10-01")).toMatchObject({ status: "error" });
  });
  it("never treats transport failure as success", async () => {
    vi.mocked(authFetch).mockRejectedValue(
      new TypeError("Network unavailable"),
    );
    expect(await call()).toMatchObject({ status: "error" });
  });
  it.each([
    {},
    { answer: "", intent: "question", proposal: null, capabilityGap: null },
    {
      answer: "Review.",
      intent: "change_request",
      proposal: {
        summary: "Rename.",
        ops: [
          {
            op: "update_bill",
            rationale: "Rename.",
            targetId: "bill",
            name: "New name",
            amountCents: null,
          },
        ],
      },
      capabilityGap: null,
    },
    {
      answer: "Review.",
      intent: "unsupported",
      proposal: null,
      capabilityGap: null,
    },
  ])("rejects malformed or unsafe success bodies", async (body) => {
    vi.mocked(authFetch).mockResolvedValue(new Response(JSON.stringify(body)));
    expect(await call()).toMatchObject({ status: "error" });
  });
  it("reports gap persistence success and failure separately", async () => {
    const gap = {
      request: "Calculate interest",
      reason: "Not accrued",
      suggestedFeature: "interest accrual",
    };
    vi.mocked(authFetch).mockResolvedValue(new Response(null, { status: 204 }));
    expect(await reportCapabilityGap(gap)).toBe(true);
    vi.mocked(authFetch).mockResolvedValue(new Response(null, { status: 503 }));
    expect(await reportCapabilityGap(gap)).toBe(false);
  });
});
