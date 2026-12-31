import { chunksOf, lineOf, shardOf, type Chunk } from "./chunks";
import { hash } from "./fracture";
import type { Pose } from "./stage";

export type Verdict = "verified" | "unconfirmed" | "reproduced" | "unproven" | "error";
export type RunEvent = { t: number; kind: string } & Partial<{
  stage: string; step: number; tool: string; args: Record<string, string>; thought: string; ok: boolean; text: string;
  gate: "reproduction" | "repair"; reason: string; detail: string; code: string; path: string; diff: string;
  passed: number; failed: number; files: { path: string; lines: number }[]; verdict: Verdict; summary: string;
  /** Which attempt this belongs to, and in a cross-check whose repair met whose test. */
  broke: string[]; review: string[]; kept: number; changed: number;
  n: number; patch: number; test: number; winner: number;
  /** Two repairs compared on calls that worked before: how many were tried, and how many only one of them changed. */
  one: number; two: number; tried: number; only_one: number; only_two: number; both: number;
  examples: { call: string; before: string; one: string; two: string }[];
}>;
export type Judge = { solved: boolean; passed: number; needed: number; broke: number } | null;
export type Summary = {
  id: string; repo: string; number: number; title: string; url: string; verdict: Verdict; judge: Judge;
  steps: number; seconds: number; attempts: number; merged: string | null; model: string;
};
export type Etch = { path: string; from: number; code: string };
export type Run = Summary & {
  body: string; reason: string; patch: string; test: string; summary: string; baseline: number; tokens: number;
  /** What is written on each shard: real lines from the repository, at the commit the agent worked on. */
  etch: Etch[]; winner: number; maintainerDiff: string | null; fixPr: number | null; events: RunEvent[];
};

export const seedOf = (id: string) => hash(id);

/** What a visitor should conclude. A fix that fails the maintainers' tests is never called mended. */
export function conclusion(r: Pick<Summary, "verdict" | "judge">) {
  if (r.verdict === "verified" && r.judge?.solved !== false) return { mended: true, label: "Mended" };
  if (r.verdict === "verified") return { mended: false, label: "Passed its own checks, failed the maintainers' tests" };
  if (r.verdict === "unconfirmed") return { mended: false, label: "Repair found, but not confirmed" };
  if (r.verdict === "reproduced") return { mended: false, label: "Bug proven, not fixed" };
  if (r.verdict === "unproven") return { mended: false, label: "Bug not reproduced" };
  return { mended: false, label: "Stopped by an error" };
}

/** Works out the bowl from what had happened by event `upTo`. Nothing here is decoration. */
export function poseAt(run: Pick<Run, "events" | "verdict" | "judge">, upTo: number): Partial<Pose> {
  let chunks: Chunk[] = [];
  const pose = { spread: 0.8, flow: 0, read: [] as number[], target: null as number | null, bug: null as number | null, pulse: 0 };
  for (const e of run.events.slice(0, upTo + 1)) {
    if (e.kind === "files") chunks = chunksOf(e.files ?? []);
    // Every attempt starts again from the broken bowl and knows nothing of the last one.
    if (e.kind === "attempt") Object.assign(pose, { spread: 1, read: [], target: null, bug: null });
    if (e.kind === "cross") Object.assign(pose, { spread: 0.14, target: null, bug: null, pulse: pose.pulse + 1 });
    if (e.kind === "tool") {
      pose.pulse++;
      const path = e.args?.path;
      const start = Number(e.args?.start ?? 1), end = Number(e.args?.end ?? start + 60);
      const shard = path ? shardOf(chunks, path, e.tool === "read_file" ? Math.round((start + Math.min(end, start + 139)) / 2) : 1) : null;
      if (shard !== null) {
        pose.target = shard;
        if (!pose.read.includes(shard)) pose.read = [...pose.read, shard];
      }
    }
    if (e.kind === "gate" && e.gate === "reproduction" && e.ok) pose.spread = 0.62;
    // A repair that is turned down falls apart again.
    if (e.kind === "gate" && e.gate === "repair" && !e.ok) pose.spread = 0.78;
    if (e.kind === "edit" && e.path) {
      pose.spread = 0.36;
      pose.bug = shardOf(chunks, e.path, lineOf(e.diff));
    }
    if (e.kind === "verdict") {
      const mended = conclusion(run).mended;
      pose.target = null;
      if (e.verdict === "unconfirmed") pose.spread = 0.14;
      if (e.verdict === "verified") { pose.spread = 0; pose.flow = mended ? 1 : 0.16; }
    }
  }
  return pose;
}

/** The part of a recording that belongs to the attempt that decided the outcome. */
export function winningSpan({ events, winner }: Pick<Run, "events" | "winner">): [number, number] {
  const from = Math.max(0, events.findIndex((e) => e.kind === "attempt" && e.n === winner));
  const to = events.findIndex((e, i) => i > from && e.kind === "attempt_end");
  return [from, to < 0 ? events.length - 1 : to];
}

export const clock = (s: number) => (s < 60 ? `${Math.round(s)} s` : `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`);
