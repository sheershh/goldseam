"use client";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { clock, conclusion, poseAt, seedOf, type Run, type RunEvent } from "@/lib/run";
import { setEtch, setPose } from "@/lib/stage";
import { Code, Diff } from "./Code";
import Prose from "./Prose";

const SHOWN = new Set(["issue", "files", "sealed", "baseline", "tool", "gate", "edit", "attempt", "cross", "alike", "exam", "suite", "beside", "verdict"]);

function headline(e: RunEvent, run: Pick<Run, "verdict" | "judge">): string {
  const a = e.args ?? {};
  switch (e.kind) {
    case "issue": return "Reads the issue";
    case "files": return `Lists ${e.files?.length} source files`;
    case "sealed": return "Cuts the sandbox off from the network";
    case "baseline": return `Runs the project's tests: ${e.passed} pass${e.failed ? `, ${e.failed} already fail` : ""}`;
    case "gate": return e.gate === "reproduction" ? (e.ok ? "Bug proven" : "Test rejected") : e.ok ? "Repair proven" : "Repair rejected";
    case "edit": return `Edits ${e.path}`;
    case "attempt": return `Attempt ${e.n} starts`;
    case "cross": return `Repair ${e.patch} ${e.ok ? "passes" : "fails"} the test from attempt ${e.test}`;
    case "alike": return !e.tried ? "Nearby calls could not be compared" : e.ok ? "Both repairs behave the same" : "The two repairs behave differently";
    case "exam": return `The fix ${e.ok ? "passes" : "fails"} test ${e.test}`;
    case "suite": return e.broke?.length ? `The fix breaks ${e.broke.length} of the project's tests` : "The project's tests still pass";
    case "beside": return e.tried ? `Makes ${e.tried.toLocaleString("en")} nearby calls: ${e.changed} change` : "Nearby calls could not be compared";
    case "verdict": return conclusion({ ...run, verdict: e.verdict! }).label;
    case "tool":
      if (e.tool === "search") return `Searches for ${short(a.query)}`;
      if (e.tool === "read_file") return `Reads ${a.path ?? "a file"}${a.start ? ` from line ${a.start}` : ""}`;
      if (e.tool === "list_files") return `Lists ${a.path || "the repository"}`;
      if (e.tool === "run_python") return "Tries something in Python";
      if (e.tool === "write_test") return "Writes a test for the bug";
      if (e.tool === "edit_file") return `Proposes an edit to ${a.path ?? "a file"}`;
      if (e.tool === "check_fix") return "Asks for the repair to be checked";
      return e.tool ?? "";
    default: return e.kind;
  }
}
const short = (s = "") => (s.length > 48 ? `${s.slice(0, 48)}…` : s);

function Detail({ e, result, body }: { e: RunEvent; result?: RunEvent; body: string }) {
  if (e.kind === "issue") return <Code text={body} max={40} />;
  if (e.kind === "files") return <Code text={(e.files ?? []).map((f) => `${String(f.lines).padStart(5)}  ${f.path}`).join("\n")} max={24} />;
  if (e.kind === "sealed") return <p>Dependencies are installed, so the repository&apos;s code can now run without being able to reach anything.</p>;
  if (e.kind === "baseline") return <p>These are the tests a repair is not allowed to break.</p>;
  if (e.kind === "attempt") return <p>{e.n === 1 ? "It starts from the issue and an untouched copy of the code." : "It starts over on an untouched copy, and is told nothing about the attempts before it."}</p>;
  if (e.kind === "cross") return <p>{e.ok ? "Two attempts that never saw each other agree on what fixed means here." : "The two attempts disagree about what the correct behaviour is, so neither can vouch for the other."}</p>;
  if (e.kind === "alike") return e.ok
    ? <p>{e.tried ? `Both were tried on ${e.tried.toLocaleString("en")} calls that worked before, most of them small variations on the project's tests.` : "The changed code is not called in a way that can be repeated, so this check was skipped."}</p>
    : <><p>The two repairs do not treat these calls the same, so at least one of them is wrong. A repair that changes a working call which the other leaves alone loses its say.</p>
      <Code text={(e.examples ?? []).map((x) => `${x.call}\n  before    ${x.before}\n  repair ${e.one}  ${x.one}\n  repair ${e.two}  ${x.two}`).join("\n\n")} max={40} /></>;
  if (e.kind === "exam") return <><p>This test was written from the issue alone. Its author never saw the fix.</p>{e.detail && <Code text={e.detail} max={30} />}</>;
  if (e.kind === "suite") return e.broke?.length ? <Code text={e.broke.join("\n")} /> : <p>{e.kept?.toLocaleString("en")} tests passed before the fix and pass with it.</p>;
  if (e.kind === "beside") return <p>These are calls that worked before the fix, most of them small variations on the project&apos;s own tests.</p>;
  if (e.kind === "edit") return <Diff text={e.diff ?? ""} />;
  if (e.kind === "gate") return <><p>{e.reason}</p>{e.detail && !(e.ok && e.gate === "repair") && <Code text={e.detail} max={30} />}</>;
  if (e.kind === "verdict") return <><p>{e.reason}</p>{e.summary && <Prose text={e.summary} />}</>;
  const code = e.args?.code;
  return <>{e.thought && <Prose text={e.thought} />}{code && <Code text={code} max={40} />}{result && !code && <Code text={result.text ?? ""} max={30} />}</>;
}

export default function Player({ run, live = false }: { run: Run; live?: boolean }) {
  const steps = useMemo(() => run.events.map((e, i) => ({ e, i })).filter(({ e }) => SHOWN.has(e.kind) && !(e.kind === "tool" && ["edit_file", "check_fix"].includes(e.tool ?? "") && live === false && follows(run.events, e))), [run.events, live]);
  const [at, setAt] = useState(0);
  const [playing, setPlaying] = useState(false);
  const last = steps.length - 1;
  const list = useRef<HTMLOListElement>(null);
  const seed = seedOf(run.id);

  useEffect(() => {
    if (live) { setAt(Math.max(0, last)); return; }
    setPlaying(!window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }, [live, last]);
  useEffect(() => {
    if (!playing || at >= last) { if (playing && at >= last) setPlaying(false); return; }
    const kind = steps[at]?.e.kind;
    const id = setTimeout(() => setAt((n) => Math.min(n + 1, last)), kind === "gate" || kind === "edit" || kind === "cross" ? 2400 : 1100);
    return () => clearTimeout(id);
  }, [playing, at, last, steps]);
  useEffect(() => {
    const step = steps[Math.min(at, last)];
    if (step) {
      const p = poseAt(run, step.i), narrow = window.innerWidth < 820;
      // While the agent works on one shard, move in on it. Otherwise show the whole bowl.
      const face = p.flow ? "blow" : p.bug ?? p.target ?? null, focus = typeof face === "number" ? 0.8 : 0;
      setPose({ ...p, seed, dusk: 1, face, focus, gallery: -1, moment: -1, lean: 0, x: 0.24, y: narrow ? -0.1 : focus ? 0.12 : 0.06, size: focus ? 1.75 : 0.95 });
    }
    const row = list.current?.children[at] as HTMLElement | undefined;
    // Scroll only the list, never the page, so reading is not interrupted.
    if (row && list.current) list.current.scrollTo({ top: row.offsetTop - list.current.clientHeight / 2, behavior: "smooth" });
  }, [at, last, run, seed, steps]);

  useEffect(() => setEtch(run.etch ?? []), [run.etch]);

  const current = steps[Math.min(at, last)];
  if (!current) return null;
  const result = run.events.slice(current.i + 1).find((x) => x.kind === "result" && x.step === current.e.step);
  const total = run.events.at(-1)?.t ?? 0;
  return (
    <section className="player" aria-label="What the agent did">
      <ol className="log" ref={list}>
        {steps.map(({ e, i }, n) => (
          <li key={i} className={`${e.kind}${e.ok === false ? " no" : ""}${n > at ? " later" : ""}`}>
            <button type="button" aria-current={n === at ? "step" : undefined} onClick={() => { setPlaying(false); setAt(n); }}>
              <span>{headline(e, run)}</span><time>{clock(e.t)}</time>
            </button>
          </li>
        ))}
      </ol>
      <div className="now">
        <h2>{headline(current.e, run)}</h2>
        <Detail e={current.e} result={result} body={run.body} />
      </div>
      <div className="transport">
        <button type="button" onClick={() => { if (at >= last) setAt(0); setPlaying(!playing); }}>{playing ? "Pause" : at >= last ? "Play again" : "Play"}</button>
        <input type="range" min={0} max={last} value={Math.min(at, last)} aria-label="Step" aria-valuetext={headline(current.e, run)}
          onChange={(e) => { setPlaying(false); setAt(Number(e.target.value)); }} />
        <span>{clock(current.e.t)} of {clock(total)}</span>
      </div>
      {!live && run.steps !== undefined && <p className="back"><Link href="/#runs">All runs</Link></p>}
    </section>
  );
}

/** An edit or check that went through is told by the event after it, so the request itself is not shown twice. */
function follows(events: RunEvent[], e: RunEvent) {
  return events.some((x) => x.t >= e.t && ((x.kind === "edit" && e.tool === "edit_file") || (x.kind === "gate" && x.gate === "repair" && e.tool === "check_fix")) && events.indexOf(x) - events.indexOf(e) <= 2 && events.indexOf(x) > events.indexOf(e));
}
