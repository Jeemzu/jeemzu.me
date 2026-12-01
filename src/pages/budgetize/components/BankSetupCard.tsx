import { useState } from 'react';
import type { BankSetup } from '../lib/bankSetup';

/** Copyable bank/payroll checklist for the confirmed transfers. */
export function BankSetupCard({ setup }: { setup: BankSetup }) {
  const [copied, setCopied] = useState(false);
  if (!setup.text) return null;
  return (
    <div className="bank-setup">
      <div className="bank-setup-head">
        <h4>Bank setup</h4>
        <button
          type="button"
          className="btn"
          onClick={() => {
            void navigator.clipboard.writeText(setup.text).then(() => setCopied(true));
          }}
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <ul className="bank-setup-steps">
        {setup.text.split('\n').map((line) => <li key={line}>{line}</li>)}
      </ul>
    </div>
  );
}
