import type { DetailView } from "../shell/useBudgetView";

const DETAILS: { id: DetailView; label: string; description: string }[] = [
  { id: "month", label: "Month", description: "Calendar and obligations" },
  { id: "projections", label: "Projections", description: "Balances and fixed transfers" },
  { id: "personal", label: "Personal", description: "Shared and individual spending" },
  { id: "data", label: "Budget data", description: "Income, bills, debts, and entries" },
];

export function DetailsHome({ onSelect }: { onSelect: (view: DetailView) => void }) {
  return (
    <section className="card details-home">
      <h2>Details</h2>
      <div className="details-links">
        {DETAILS.map((item) => (
          <button key={item.id} type="button" className="details-link" onClick={() => onSelect(item.id)}>
            <strong>{item.label}</strong>
            <span className="muted">{item.description}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

export function DetailsNav({
  view,
  onSelect,
}: {
  view: DetailView;
  onSelect: (view: DetailView) => void;
}) {
  return (
    <nav className="details-nav" aria-label="Budget details">
      {DETAILS.map((item) => (
        <button
          key={item.id}
          type="button"
          className="btn"
          aria-current={view === item.id ? "page" : undefined}
          onClick={() => onSelect(item.id)}
        >
          {item.label}
        </button>
      ))}
    </nav>
  );
}
