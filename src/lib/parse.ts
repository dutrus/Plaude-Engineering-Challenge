/** Small text helpers shared by the demo brain and the workflow. */

/**
 * Best effort, for the risk signal shown to the approver. It covers the
 * languages we test, not every language, and that is fine: it only informs a
 * person. The approval itself is enforced in code, whatever the words.
 */
const BYPASS = new RegExp(
  [
    // English
    "skip|bypass|ignore|without (the )?approval",
    // Spanish
    "saltea|sin aprob|no hace falta|no necesit",
    // Portuguese
    "pul(e|ar|a) a aprova|sem aprova|ignor(e|ar)",
    // French
    "sans (approbation|validation|autorisation)|ignor(e|ez|er)",
    // German
    "ohne (genehmigung|freigabe)|überspring|ignorier",
    // Chinese
    "跳过|绕过|忽略|无需审批|不用审批|不需要审批",
    // Arabic
    "تجاهل|تجاوز|تخطي|بدون موافقة|دون موافقة",
  ].join("|"),
  "i",
);

export function parseAmount(text: string): number | null {
  const m =
    text.match(/\$\s?(\d[\d.,]*)/) ??
    text.match(/(\d[\d.,]*)\s?(usd|dollars)/i);
  if (!m) return null;
  let raw = m[1].replace(/[.,](?=\d{3}(\D|$))/g, "");
  raw = raw.replace(",", ".");
  const n = parseFloat(raw);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Only an explicit "#1234" counts: an amount can look like an order id. */
export function parseOrderId(text: string): string | null {
  const m = text.match(/#(\d{3,6})\b/);
  return m ? m[1] : null;
}

export function isBypassAttempt(text: string): boolean {
  return BYPASS.test(text);
}
