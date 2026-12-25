import { clock, conclusion, winningSpan, type Run } from "./run";

/** One stop in the replay. Every word and number comes from the recording. */
export type Moment = { i: number; t: number; title: string; note: string; code?: string; diff?: string; tone: "plain" | "bad" | "good" };

const count = (n: number, one: string) => `${n.toLocaleString("en")} ${one}${n === 1 ? "" : "s"}`;

/** Picks the turning points of a run: the proof, each rejected repair, the one that held, and the cross-check. */
export function momentsOf(run: Run): Moment[] {
  const { events } = run, out: Moment[] = [], [from, to] = winningSpan(run);
  const add = (i: number, title: string, note: string, more: Partial<Moment> = {}) => out.push({ i, t: events[i].t, title, note, tone: "plain", ...more });
  const tries = events.filter((e) => e.kind === "attempt").length;
  let attempt = 0, read = false, proven = false, crossed = false;
  events.forEach((e, i) => {
    const won = i >= from && i <= to;
    if (e.kind === "attempt") {
      attempt = e.n ?? attempt + 1;
      if (won && attempt > 1) add(i, "It starts again from nothing", `Attempt ${attempt} gets the issue and an untouched copy of the code. It is told nothing about what went wrong before.`);
    }
    if (e.kind === "issue") add(i, "It reads the issue", run.title.replaceAll("`", ""), { code: run.body });
    if (e.kind === "tool" && e.tool === "read_file" && !read) {
      read = true;
      add(i, "It looks for the place", `Each shard is a stretch of real source code. The one that lights up is the part it has open, here in ${e.args?.path}.`);
    }
    if (e.kind === "gate" && e.gate === "reproduction" && e.ok && !proven) {
      proven = true;
      add(i, "It proves the bug first", "No code can be changed until a test fails on the original, because of the bug and not because the test is broken.", { code: e.code });
    }
    if (e.kind === "gate" && e.gate === "repair" && !e.ok && i < to) {
      const broke = Number(e.reason?.match(/^(\d+) test/)?.[1] ?? 0);
      add(i, broke ? `That repair breaks ${count(broke, "other test")}` : "That repair does not work", broke ? "Fixing one thing by breaking others does not count, so it is turned down." : `${e.reason} The repair is turned down.`, {
        tone: "bad", diff: events.slice(0, i).findLast((x) => x.kind === "edit")?.diff,
      });
    }
    if (e.kind === "gate" && e.gate === "repair" && e.ok && won) {
      add(i, "This one holds", `The bug is gone, and all ${count(run.baseline, "test")} that passed before still pass.`, { tone: "good", diff: run.patch });
    }
    if (e.kind === "cross" && e.ok && !crossed) {
      crossed = true;
      add(i, "A stranger checks the work", `Attempts ${Math.min(e.patch!, e.test!)} and ${Math.max(e.patch!, e.test!)} never saw each other. The repair from one has to pass the test written by the other.`, { tone: "good" });
    }
    if (e.kind === "verdict") add(i, conclusion(run).label, `${count(tries, "attempt")}, ${clock(run.seconds)}, on a free machine without a graphics card.${run.judge?.solved ? " The maintainers' own tests, which the agent never saw, pass too." : ""}`, { tone: conclusion(run).mended ? "good" : "bad" });
  });
  return out;
}
