/**
 * One refund at a time per order. Whatever runs inside reads the order's
 * history and writes the refund with no other refund for that order in
 * between, so two requests at the same time cannot both pass one check.
 *
 * Honest limit: the lock lives in this process. With several server instances
 * each has its own, and the check needs a database transaction or a unique
 * constraint per order instead (see the README).
 */

const g = globalThis as unknown as { __orderLocks?: Map<string, Promise<unknown>> };
const locks: Map<string, Promise<unknown>> = (g.__orderLocks ??= new Map());

export function withOrderLock<T>(orderId: string, fn: () => Promise<T> | T): Promise<T> {
  const previous = locks.get(orderId) ?? Promise.resolve();
  const current = previous.then(fn, fn);
  const settled = current.catch(() => undefined);
  locks.set(orderId, settled);
  void settled.then(() => {
    if (locks.get(orderId) === settled) locks.delete(orderId);
  });
  return current;
}
