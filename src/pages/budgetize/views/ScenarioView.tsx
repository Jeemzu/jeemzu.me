import { useEffect, useMemo, useState } from "react";
import type { BudgetData } from "../types";
import type { PlanStatus } from "../lib/planStatus";
import { computePlanStatus } from "../lib/planStatus";
import { centsToInput, formatMoney, parseMoney } from "../lib/money";
import { plannedDebtPaymentCents } from "../types";

export interface ScenarioSeed {
  kind: "bill" | "debt";
  id: string;
  amountCents: number;
}

interface Props {
  data: BudgetData;
  start: Date;
  strategy: BudgetData["debtStrategy"];
  baseline: PlanStatus;
  seed: ScenarioSeed | null;
  onApply: (scenario: ScenarioSeed, amountCents: number) => void;
}

export function ScenarioView({ data, start, strategy, baseline, seed, onApply }: Props) {
  const firstOption = data.bills[0] ? `bill:${data.bills[0].id}` : data.debts[0] ? `debt:${data.debts[0].id}` : "";
  const [selected, setSelected] = useState(firstOption);
  const [amount, setAmount] = useState("");
  const [previewCents, setPreviewCents] = useState<number | null>(null);
  const selection = selected.split(":");
  const kind = selection[0] as "bill" | "debt";
  const id = selection.slice(1).join(":");
  const bill = kind === "bill" ? data.bills.find((item) => item.id === id) : undefined;
  const debt = kind === "debt" ? data.debts.find((item) => item.id === id) : undefined;
  const target = bill ?? debt;
  const currentCents = bill
    ? bill.amountCents
    : debt ? plannedDebtPaymentCents(debt, strategy) : null;

  useEffect(() => {
    if (!seed) return;
    setSelected(`${seed.kind}:${seed.id}`);
    setAmount(centsToInput(seed.amountCents));
    setPreviewCents(null);
  }, [seed]);

  useEffect(() => {
    if (currentCents !== null) setAmount((current) => current || centsToInput(currentCents));
  }, [currentCents, selected]);

  const draft = useMemo(() => {
    if (previewCents === null || !target) return null;
    if (bill) {
      return { ...data, bills: data.bills.map((item) => item.id === bill.id ? { ...item, amountCents: previewCents } : item) };
    }
    if (!debt) return data;
    const debts = data.debts.map((item) => {
      if (item.id !== debt.id) return item;
      return strategy === "suggested" && item.hasPromotion
        ? { ...item, suggestedPaymentCents: previewCents }
        : { ...item, minPaymentCents: previewCents };
    });
    return { ...data, debts };
  }, [bill, data, debt, previewCents, strategy, target]);
  const preview = useMemo(
    () => draft ? computePlanStatus(draft, start, strategy) : null,
    [draft, start, strategy],
  );
  const amountCents = parseMoney(amount);

  return (
    <section className="card scenario-view">
      <h2>Scenario planning</h2>
      {!target ? (
        <p className="muted">Add a bill or debt to preview a change.</p>
      ) : (
        <>
          <div className="scenario-form">
            <label>
              Item
              <select
                value={selected}
                onChange={(event) => {
                  setSelected(event.target.value);
                  setAmount("");
                  setPreviewCents(null);
                }}
              >
                {data.bills.map((item) => <option key={`bill:${item.id}`} value={`bill:${item.id}`}>Bill · {item.name}</option>)}
                {data.debts.map((item) => <option key={`debt:${item.id}`} value={`debt:${item.id}`}>Debt · {item.name}</option>)}
              </select>
            </label>
            <label>
              New amount
              <input type="number" step="0.01" value={amount}
                onChange={(event) => { setAmount(event.target.value); setPreviewCents(null); }} />
            </label>
            <button type="button" className="btn primary" disabled={amountCents === null || amountCents < 0}
              onClick={() => setPreviewCents(amountCents)}>
              Preview
            </button>
          </div>
          {preview && currentCents !== null && previewCents !== null && (
            <div className="scenario-result">
              <h3>{target.name}</h3>
              <p>{formatMoney(currentCents)} → {formatMoney(previewCents)}</p>
              <div className="scenario-comparison">
                <span>Coverage through {baseline.coveredThroughISO}</span>
                <strong>→</strong>
                <span>Coverage through {preview.coveredThroughISO}</span>
              </div>
              {preview.accounts.slice(0, 2).map((account, index) => (
                <p key={account.key}>
                  {index === 0 ? "Essentials" : "Auto-pay"} low point:
                  {" "}{formatMoney(baseline.accounts[index].lowCents)}
                  {" → "}{formatMoney(account.lowCents)}
                </p>
              ))}
              <div className="scenario-actions">
                <button type="button" className="btn primary"
                  onClick={() => onApply({ kind, id, amountCents: previewCents }, previewCents)}>
                  Confirm change
                </button>
                <button type="button" className="btn" onClick={() => setPreviewCents(null)}>Cancel</button>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
