/**
 * Fake order book for the demo. A real deployment would call the store's API
 * inside the lookupOrder step.
 */
export type Order = { id: string; paid: number; delivered: boolean };

const ORDERS: Record<string, Order> = {
  "1042": { id: "1042", paid: 30, delivered: true },
  "1999": { id: "1999", paid: 120, delivered: true },
  "2210": { id: "2210", paid: 800, delivered: false },
  "3301": { id: "3301", paid: 2000, delivered: false },
};

export function getOrder(id: string): Order | null {
  return ORDERS[id.replace("#", "")] ?? null;
}
