const PREFIXES = [
  /^purchase authorized on \d{1,2}\/\d{1,2}\s*/,
  /^(?:pos|debit card|check ?card|visa|card)\s+(?:purchase|debit|payment)?\s*/,
  /^(?:ach|electronic|online|recurring|preauthorized|autopay)\s+(?:debit|credit|payment|pmt|transfer|withdrawal|deposit)?\s*/,
  /^(?:direct dep(?:osit)?|dir dep)\s*/,
  /^(?:sq|tst|sp|pp|paypal)\s*\*\s*/,
];
const NOISE = /\b(?:ppd|web|ccd|tel|id|ref|conf|trace|des|indn|co id|pmt|payment|purchase)\b[:.]?/g;
const STATE_SUFFIX = /\s+[a-z]{2}$/;

/** Stable grouping key for a merchant: lower case, no dates, numbers, ids or processor prefixes. */
export function merchantKey(description: string): string {
  let text = description.toLowerCase();
  for (let changed = true; changed; ) {
    changed = false;
    for (const prefix of PREFIXES) {
      const next = text.replace(prefix, '');
      if (next !== text) {
        text = next;
        changed = true;
      }
    }
  }
  text = text
    .replace(/\d{1,2}\/\d{1,2}(?:\/\d{2,4})?/g, ' ')
    .replace(/[#*]\S*/g, ' ')
    .replace(/\S*\d\S*/g, ' ')
    .replace(/[^a-z&' ]/g, ' ')
    .replace(NOISE, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const words = text.split(' ').filter(Boolean);
  if (words.length > 2) text = words.join(' ').replace(STATE_SUFFIX, '');
  return text.split(' ').filter(Boolean).slice(0, 4).join(' ') || description.trim().toLowerCase().slice(0, 40);
}

export function merchantDisplay(key: string): string {
  return key.replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
}
