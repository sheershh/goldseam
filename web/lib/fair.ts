/** Who may start a run. The free model allowance is small and shared, so it is spent carefully. */
export const DAY = 24 * 3600_000;
export const PER_DAY = 3; // for visitors
export const KEPT_BACK = 1; // for demonstrations, through a private link
export const LONGEST = 46 * 60_000; // a sandbox cannot live longer than 45 minutes
const LIMIT_REST = 3 * 3600_000; // how long to wait after the model's own daily limit was hit

export type Past = { started: number; visitor: string; status: string; problem: string | null };
export type Refusal = { reason: "busy" | "yours" | "day"; opens: number | null };

/** `past` holds the runs of the last 24 hours. Returns null when a new run may start. */
export function refusal(past: Past[], visitor: string, owner: boolean, now: number): Refusal | null {
  if (past.some((r) => r.status === "running")) return { reason: "busy", opens: null };
  const limited = past.filter((r) => r.problem === "limit").map((r) => r.started + LIMIT_REST).filter((t) => t > now);
  if (limited.length) return { reason: "day", opens: Math.max(...limited) };
  const counted = past.map((r) => r.started).sort((a, b) => a - b), most = owner ? PER_DAY + KEPT_BACK : PER_DAY;
  if (counted.length >= most) return { reason: "day", opens: counted[counted.length - most] + DAY };
  // A run we failed to finish is not held against the person who asked for it.
  const own = owner ? undefined : past.find((r) => r.visitor === visitor && r.status !== "failed");
  return own ? { reason: "yours", opens: own.started + DAY } : null;
}

export function explain({ reason, opens }: Refusal, now: number): string {
  const hours = opens ? Math.max(1, Math.ceil((opens - now) / 3600_000)) : 0;
  const when = hours === 1 ? "within the hour" : `in about ${hours} hours`;
  if (reason === "busy") return "Goldseam is working on another bug right now, and takes one at a time. Try again in a few minutes.";
  if (reason === "yours") return `You have had today's bug. Everyone gets one a day because the free allowance is shared. You can start another ${when}.`;
  return `Today's live repairs are used up, because the free allowance is small. The next one opens ${when}.`;
}
