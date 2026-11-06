/**
 * Two cheap guards for the routes anyone can call without a login
 * (/api/chat, /api/followup, /api/audit/verify): a cap on the request body,
 * and a per-IP limit of requests per minute.
 *
 * Honest limits, also in the README:
 * - The counts live in this process's memory. With several instances each
 *   counts on its own, and a restart forgets them. A shared store (Redis, the
 *   platform's own rate limiting) is the real version.
 * - The IP comes from X-Forwarded-For. Behind a proxy that sets it (Vercel
 *   does) that is the client's address; reached directly, a client can write
 *   any value there and get a fresh count.
 */

type Bucket = { count: number; resetAt: number };
const g = globalThis as unknown as { __rateBuckets?: Map<string, Bucket> };
const buckets: Map<string, Bucket> = (g.__rateBuckets ??= new Map());
const WINDOW_MS = 60_000;

function clientIp(req: Request): string {
  const forwarded = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || req.headers.get("x-real-ip") || "unknown";
}

/** A 429 response if this IP went over the limit for this route, else null. */
export function rateLimited(req: Request, route: string): Response | null {
  const limit = Number(process.env.RATE_LIMIT_PER_MINUTE) || 30;
  const now = Date.now();
  const key = `${route}:${clientIp(req)}`;
  let bucket = buckets.get(key);
  if (!bucket || now >= bucket.resetAt) {
    bucket = { count: 0, resetAt: now + WINDOW_MS };
    buckets.set(key, bucket);
  }
  bucket.count++;

  // Keep memory bounded: drop finished windows once the map grows.
  if (buckets.size > 10_000) {
    for (const [k, b] of buckets) if (now >= b.resetAt) buckets.delete(k);
  }

  if (bucket.count <= limit) return null;
  return Response.json(
    { error: "too_many_requests" },
    { status: 429, headers: { "retry-after": String(Math.ceil((bucket.resetAt - now) / 1000)) } },
  );
}

/**
 * Reads a JSON body of at most maxBytes. Stops reading as soon as it goes
 * over, so a huge body is never held in memory. Bad JSON reads as null.
 */
export async function readJsonCapped(
  req: Request,
  maxBytes: number,
): Promise<{ ok: true; body: unknown } | { ok: false; response: Response }> {
  const read = await readTextCapped(req, maxBytes);
  if (!read.ok) return read;
  try {
    return { ok: true, body: JSON.parse(read.text) };
  } catch {
    return { ok: true, body: null };
  }
}

/** The raw body as text, at most maxBytes (Slack signs the raw body). */
export async function readTextCapped(
  req: Request,
  maxBytes: number,
): Promise<{ ok: true; text: string } | { ok: false; response: Response }> {
  const tooLarge = () => ({
    ok: false as const,
    response: Response.json({ error: "body_too_large" }, { status: 413 }),
  });
  if (Number(req.headers.get("content-length")) > maxBytes) return tooLarge();
  if (!req.body) return { ok: true, text: "" };

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return tooLarge();
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, text: new TextDecoder().decode(bytes) };
}
