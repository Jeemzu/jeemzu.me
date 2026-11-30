import { z } from "zod";
import type { BudgetData } from "../pages/budgetize/types";
import { authFetch } from "./authFetch";

const API_BASE_URL = import.meta.env.VITE_API_URL || "http://localhost:5050/api";

const serverDaySchema = z.object({
  dateISO: z.iso.date(),
  essentialsBalanceCents: z.number().int(),
  autopayBalanceCents: z.number().int(),
  people: z.array(z.object({
    personId: z.string(),
    balanceCents: z.number().int(),
  })),
});

const forecastSchema = z.object({ days: z.array(serverDaySchema) });
export type ServerForecastDay = z.infer<typeof serverDaySchema>;

export async function getBudgetForecast(
  budget: BudgetData,
  today: string,
): Promise<{ day: ServerForecastDay } | { error: string }> {
  try {
    const response = await authFetch(`${API_BASE_URL}/budget/forecast`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ budget, today }),
    });
    if (response.status === 401 || response.status === 403) {
      return { error: "Sign in again to run the server forecast." };
    }
    if (!response.ok) return { error: "The server forecast is unavailable. Try again later." };
    const parsed = forecastSchema.safeParse(await response.json());
    if (!parsed.success) return { error: "The server returned an invalid forecast." };
    const day = parsed.data.days.find((entry) => entry.dateISO === today);
    return day ? { day } : { error: "The server forecast does not cover today." };
  } catch {
    return { error: "The server forecast is unavailable. Check your connection and try again." };
  }
}
