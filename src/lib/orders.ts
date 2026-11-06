/**
 * Fake order book for the demo. A real deployment would call the store's API
 * inside the lookupOrder step.
 */
import { testSwitch } from "./test-switch.ts";

export type Order = { id: string; paid: number; delivered: boolean };

const ORDERS: Record<string, Order> = {
  "1042": { id: "1042", paid: 30, delivered: true },
  "1999": { id: "1999", paid: 120, delivered: true },
  "2210": { id: "2210", paid: 800, delivered: false },
  "3301": { id: "3301", paid: 2000, delivered: false },
};

/**
 * Test orders, for the evals only, so every check can use an order nobody
 * refunded yet: "9", a template digit, then 6 digits. 91xxxxxx is paid like
 * #1042, 92 like #1999, 93 like #2210 and 94 like #3301.
 *
 * They exist only with EVAL_FIXTURES=1, and never in a production build,
 * whatever the environment says: in a real store, made-up orders are free
 * money. The server warns at startup when the flag is on.
 */
const TEMPLATES: Record<string, string> = { "1": "1042", "2": "1999", "3": "2210", "4": "3301" };
const TEST_ORDER = /^9([1-4])\d{6}$/;

export function testOrdersOn(): boolean {
  return testSwitch("EVAL_FIXTURES") === "1";
}

/**
 * The one spelling of an order id, or null if it is not one: 3 to 8 ASCII
 * digits, with at most a leading "#" and surrounding spaces. Every count and
 * every log line uses this form, so "#3301" and "3301" are the same order.
 */
export function normalizeOrderId(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const id = raw.trim().replace(/^#/, "");
  return /^[0-9]{3,8}$/.test(id) ? id : null;
}

export function getOrder(raw: string): Order | null {
  const id = normalizeOrderId(raw);
  if (id === null) return null;
  // Own keys only: "constructor" or "__proto__" must never look like an order.
  if (Object.hasOwn(ORDERS, id)) return ORDERS[id];
  const test = TEST_ORDER.exec(id);
  if (test && testOrdersOn()) return { ...ORDERS[TEMPLATES[test[1]]], id };
  return null;
}
