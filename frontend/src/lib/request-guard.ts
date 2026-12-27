/**
 * Shared request checks for the public API routes (relay, ipfs, contact).
 *
 * Counters are in-memory: they reset on cold start and are per-instance, so they
 * slow abuse rather than prevent it. Put a shared store or the Vercel Firewall in
 * front for hard guarantees.
 */

interface Bucket {
  count: number;
  resetAt: number;
}

const MAX_TRACKED = 10_000;

/** Fixed-window limiter. Returns a function that is `false` once `key` is over. */
export function createRateLimiter(limit: number, windowMs: number) {
  const buckets = new Map<string, Bucket>();
  return (key: string, now = Date.now()): boolean => {
    const b = buckets.get(key);
    if (b && now < b.resetAt) {
      b.count += 1;
      return b.count <= limit;
    }
    if (buckets.size >= MAX_TRACKED) {
      for (const [k, v] of buckets) if (now >= v.resetAt) buckets.delete(k);
      // Still full of live entries: evict the oldest so memory stays bounded.
      if (buckets.size >= MAX_TRACKED) buckets.delete(buckets.keys().next().value as string);
    }
    buckets.delete(key);
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  };
}

/**
 * Total allowance per UTC day across all callers. `take` returns `false` when
 * `amount` no longer fits; a negative amount gives an unused share back.
 */
export function createDailyBudget(limit: () => number) {
  let day = -1;
  let used = 0;
  return (amount: number, now = Date.now()): boolean => {
    const today = Math.floor(now / 86_400_000);
    if (today !== day) {
      day = today;
      used = 0;
    }
    // Written so that a malformed limit (NaN) refuses instead of allowing all.
    if (!(used + amount <= limit())) return false;
    used = Math.max(0, used + amount);
    return true;
  };
}

/** Like {@link createDailyBudget}, with a separate allowance for every key. */
export function createDailyShares(limit: () => number) {
  let day = -1;
  let shares = new Map<string, ReturnType<typeof createDailyBudget>>();
  return (key: string, amount: number, now = Date.now()): boolean => {
    const today = Math.floor(now / 86_400_000);
    if (today !== day) {
      day = today;
      shares = new Map();
    }
    let take = shares.get(key);
    if (!take) {
      if (shares.size >= MAX_TRACKED) return false;
      shares.set(key, (take = createDailyBudget(limit)));
    }
    return take(amount, now);
  };
}

/** Client IP. Vercel overwrites these headers, so clients can't spoof them there. */
export function clientIp(req: Request): string {
  return (
    req.headers.get('x-real-ip')?.trim() ||
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    'unknown'
  );
}

/**
 * Rejects cross-site browser requests. With `allowlist` (comma-separated origins)
 * a listed Origin is required; otherwise a present Origin must match the host.
 */
export function originAllowed(req: Request, allowlist?: string): boolean {
  const origin = req.headers.get('origin');
  const allowed = (allowlist ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (allowed.length > 0) return !!origin && allowed.includes(origin);
  if (!origin) return true;
  try {
    return new URL(origin).host === req.headers.get('host');
  } catch {
    return false;
  }
}

/** Reads a request or response body without buffering more than `maxBytes`; `null` if it is larger. */
export async function readBody(
  { headers, body }: Pick<Request | Response, 'headers' | 'body'>,
  maxBytes: number,
): Promise<Uint8Array<ArrayBuffer> | null> {
  if (Number(headers.get('content-length') ?? 0) > maxBytes) return null;
  const reader = body?.getReader();
  if (!reader) return new Uint8Array(0);
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
