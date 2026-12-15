// Caps on the routes that reach the model through the label service (app/api/read,
// app/api/assess, app/api/names): each call can cost money, and a public address can be
// called by anyone. Off unless RATE_LIMIT=1 (set where the app is hosted), so the laptop
// demo and the benchmarks are never slowed. Counts are kept in memory: one server, and a
// restart starts them again.
export type Kind = "read" | "assess" | "names";

/** Per kind: [calls per address per hour, calls from everyone per day]. */
const DEFAULTS: Record<Kind, [number, number]> = {
  read: [20, 300],
  assess: [40, 600],
  names: [120, 2000],
};
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

interface Count { start: number; n: number }
const counts = new Map<string, Count>();

function take(key: string, max: number, windowMs: number, now: number): boolean {
  const c = counts.get(key);
  if (!c || now - c.start >= windowMs) {
    counts.set(key, { start: now, n: 1 });
    return true;
  }
  if (c.n >= max) return false;
  c.n += 1;
  return true;
}

function limits(kind: Kind): [number, number] {
  const [perHour, perDay] = DEFAULTS[kind];
  const env = (name: string, fallback: number) => {
    const v = Number(process.env[name]);
    return Number.isInteger(v) && v > 0 ? v : fallback;
  };
  const K = kind.toUpperCase();
  return [env(`LIMIT_${K}_PER_HOUR`, perHour), env(`LIMIT_${K}_PER_DAY`, perDay)];
}

/** The caller's address as the host's proxy reports it. */
export function clientAddress(request: Request): string {
  return request.headers.get("fly-client-ip")
    ?? request.headers.get("x-forwarded-for")?.split(",")[0].trim()
    ?? "unknown";
}

/** False when this caller, or everyone together, has used up the allowance for `kind`. */
export function allowed(request: Request, kind: Kind, now = Date.now()): boolean {
  if (process.env.RATE_LIMIT !== "1") return true;
  const [perHour, perDay] = limits(kind);
  if (counts.size > 10_000) {
    for (const [k, c] of counts) if (now - c.start >= DAY) counts.delete(k);
  }
  // the address first: a caller over their own allowance doesn't use up everyone's
  return take(`${kind}:${clientAddress(request)}`, perHour, HOUR, now) && take(`${kind}:*`, perDay, DAY, now);
}

/** For tests. */
export function resetLimits() {
  counts.clear();
}
