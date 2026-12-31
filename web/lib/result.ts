import type { RunEvent, Verdict } from "./run";

export type Outcome = { verdict: Verdict; reason: string; patch: string; test: string; summary: string; winner: number; baseline_passed: number;
} & Beside;
/** Calls that worked before the repair and were made again with it. Older runs did not have this check. */
export type Beside = { tried?: number | null; changed?: number; changes?: Change[] };
/** What was found about a fix that somebody else wrote. */
export type Check = {
  verdict: "holds" | "fails" | "unclear"; reason: string; broke: string[]; review: string[]; notes: string[]; detail: string; baseline_passed: number;
  exams: { n: number; code: string; ok: boolean; after: string }[];
} & Beside;
export type Change = { call: string; before: string; after: string };
export type LiveRun = {
  issue: { repo: string; number: number; title: string; body: string; url: string; base: string; pull?: { number: number; title: string; url: string; head: string } };
  status: "running" | "done" | "failed"; problem: string | null; seconds: number;
  result: { outcome?: Outcome; check?: Check } | null; events: RunEvent[]; more: boolean;
};

export const PHASES = ["Read the code", "Prove the bug", "Fix it", "Check the fix"] as const;
export const CHECK_PHASES = ["Read the code", "Write tests for the bug", "Try the fix", "Look for side effects"] as const;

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

export function checkPhaseOf(events: RunEvent[]): number {
  return events.reduce((phase, e) => e.kind === "attempt" ? 1 : e.kind === "fix" ? 2 : e.kind === "stage" && e.stage === "beside" ? 3 : phase, 0);
}

/** The result of a check in one line. "Looks right" is as far as it goes, because this check misses convincing wrong fixes. */
export function checked(c: Check): { title: string; text: string } {
  if (c.verdict === "holds") return { title: "It looks right", text: "Tests written from the issue alone, without seeing this fix, fail on the old code and pass with it. Nothing in the project's own tests broke." };
  if (c.verdict === "fails") return { title: "It breaks existing tests", text: "Some of the project's own tests passed before this fix and fail with it." };
  return { title: "We can't tell", text: "" };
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
export function beside(o: Beside): string | null {
  if (o.tried === undefined || o.tried === null) return null;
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

/** Side effect lists that were our own mistake. The list is replaced by the reason, and the recorded steps stay as they were. */
export const LIST_WITHDRAWN: Record<string, string> = {
  "VF5to9LL0k8J":
    "This page first listed 224 changed answers, and the examples it showed were not real. That was a fault in Goldseam and not in this fix: it handed the library a copy of a marker object that the library only recognises in the original. With that corrected, the changes we could repeat were all the bug itself being fixed.",
};
