import type { RunEvent, Verdict } from "./run";

export type Outcome = { verdict: Verdict; reason: string; patch: string; test: string; summary: string; winner: number; baseline_passed: number;
  /** Calls that worked before the repair and were made again with it. Older runs did not have this check. */
  tried?: number; changed?: number; changes?: Change[];
};
export type Change = { call: string; before: string; after: string };
export type LiveRun = {
  issue: { repo: string; number: number; title: string; body: string; url: string; base: string };
  status: "running" | "done" | "failed"; problem: string | null; seconds: number;
  result: { outcome: Outcome } | null; events: RunEvent[]; more: boolean;
};

export const PHASES = ["Read the code", "Prove the bug", "Fix it", "Check the fix"] as const;

/** Which of the four plain steps a run has reached. Later attempts start again from the second one. */
export function phaseOf(events: RunEvent[]): number {
  let phase = 0;
  for (const e of events) {
    if (e.kind === "attempt") phase = 1;
    if (e.kind === "gate" && e.gate === "reproduction" && e.ok) phase = 2;
    if ((e.kind === "gate" && e.gate === "repair" && e.ok) || e.kind === "cross") phase = 3;
    if (e.kind === "gate" && e.gate === "repair" && !e.ok) phase = 2;
  }
  return phase;
}

/** The answer in one line. Never surer than the checks were. */
export function answer(o: Outcome): { title: string; text: string; good: boolean } {
  if (o.verdict === "verified") return { good: true, title: "A fix that passed every check", text: "" };
  if (o.verdict === "unconfirmed") return { good: false, title: "A possible fix, not confirmed", text: "Goldseam proved the bug and found a change that passes its own checks, but a second attempt did not back it up." };
  if (o.verdict === "reproduced") return { good: false, title: "Bug proven, but not fixed", text: "Goldseam wrote a test that shows the bug. None of its fixes passed the checks, so it offers none." };
  return { good: false, title: "It could not show the bug", text: "Goldseam could not write a test that fails because of this bug, so it did not try to fix it. That does not mean the bug is not real." };
}

/** What the checks showed, taken from the recorded steps and not from the model's words. */
export function proof(o: Outcome, events: RunEvent[]): string[] {
  if (!o.patch) return [];
  const crossed = events.filter((e) => e.kind === "cross" && e.patch === o.winner && e.ok).length;
  return [
    "A new test failed on the old code, and passes with this change.",
    ...(o.baseline_passed ? [`All ${o.baseline_passed.toLocaleString("en")} of the project's tests that passed before still pass.`] : ["The project had no tests we could run, so nothing guards against side effects."]),
    ...(crossed ? ["It also passes a test written by a separate attempt that never saw it."] : []),
  ];
}

/** What the repair does to nearby calls that used to work, or null for runs made before this was checked. */
export function beside(o: Outcome): string | null {
  if (!o.patch || o.tried === undefined) return null;
  if (!o.tried) return "Calls to the changed code could not be repeated here, so side effects were not checked.";
  const made = o.tried.toLocaleString("en"), changed = o.changed ?? 0;
  if (!changed) return `We made ${made} calls that worked before the change, most of them small variations on the project's own tests. All of them still give the same answer.`;
  return `We made ${made} calls that worked before the change. ${changed.toLocaleString("en")} now ${changed === 1 ? "gives" : "give"} something else. Some of that may be the bug being fixed, so check that these are what you want:`;
}

export function trouble(problem: string | null): string {
  if (problem === "limit") return "The free allowance for today ran out in the middle of this repair. Nothing is wrong with the bug you chose, so it can be tried again later.";
  if (problem === "lost") return "This repair ran out of time or lost its machine before it finished.";
  return "This repair stopped before it could finish. Usually that means the project could not be installed or its tests could not be run.";
}

/** Runs a person has read afterwards. Passing the checks is not the same as being right. */
export const READ_BY_HAND: Record<string, string> = {
  "fBfAKLS-Bk3N":
    "We read this one by hand, and it should not be used as it is. It fixes the bug that was reported, but it also drops repeated separators when the separator is not None, which worked before. No test in the project covers that case.",
};
