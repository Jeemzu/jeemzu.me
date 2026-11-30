/**
 * Strips identifiers from statement text before anything leaves the browser:
 * account/card/reference numbers, masked numbers, emails, phone numbers and
 * long codes that mix letters and digits.
 */
export function redactStatementText(text: string): string {
  return text
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[email]')
    .replace(/(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/g, '#')
    .replace(/[x*•]{2,}[\s-]?\d{2,}/gi, '#')
    .replace(/\b(?=[a-z0-9]*\d)(?=[a-z0-9]*[a-z])[a-z0-9]{8,}\b/gi, '#')
    .replace(/\d(?:[\s-]?\d){3,}/g, '#')
    .replace(/#(?:[\s-]*#)+/g, '#')
    .replace(/\s+/g, ' ')
    .trim();
}
