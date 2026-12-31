"use client";
import { useEffect, useMemo, useState } from "react";
import { answer, beside, CHECK_PHASES, checked, checkPhaseOf, LIST_WITHDRAWN, PHASES, phaseOf, proof, READ_BY_HAND, trouble, type Beside, type Check, type LiveRun } from "@/lib/result";
import { clock, type Run, type RunEvent } from "@/lib/run";
import { Code, Diff } from "./Code";
import Player from "./Player";
import Prose from "./Prose";

/** Follows a run as it happens, and stays as its result page afterwards. */
export default function Live({ id }: { id: string }) {
  const [run, setRun] = useState<LiveRun | null>(null);
  const [events, setEvents] = useState<RunEvent[]>([]);
  const [error, setError] = useState("");
  const [seconds, setSeconds] = useState(0);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>, over = false, misses = 0;
    const all: RunEvent[] = [];
    async function look() {
      try {
        const res = await fetch(`/api/runs/${id}?after=${all.length - 1}`);
        if (over) return;
        if (res.status === 404) return setError("There is no repair at this address.");
        if (!res.ok) throw new Error(String(res.status));
        const next: LiveRun = await res.json();
        if (over) return;
        misses = 0; setError("");
        if (next.events.length) { all.push(...next.events); setEvents([...all]); }
        setRun(next); setSeconds(next.seconds);
        if (next.more) return void look();
        if (next.status !== "running") return;
      } catch {
        if (++misses > 2) setError("The connection was lost. Trying again.");
      }
      if (!over) timer = setTimeout(look, document.hidden ? 15_000 : 3000);
    }
    look();
    return () => { over = true; clearTimeout(timer); };
  }, [id]);

  const running = run?.status === "running";
  useEffect(() => {
    if (!running) return;
    const tick = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(tick);
  }, [running]);

  const outcome = run?.result?.outcome, check = run?.result?.check;
  const shown = useMemo(() => run && events.length > 0 ? ({
    id: `${run.issue.repo}-${run.issue.number}`, ...run.issue, verdict: outcome?.verdict ?? "unproven", judge: null, events, etch: [],
  } as unknown as Run) : null, [run, events, outcome]);

  if (!run) return <div className="run-head"><h1>{error || "Opening the repair"}</h1></div>;
  const { issue } = run, pull = issue.pull, phases = pull ? CHECK_PHASES : PHASES, phase = pull ? checkPhaseOf(events) : phaseOf(events), a = outcome && answer(outcome);
  return (
    <>
      <div className="run-head">
        <h1>{pull ? pull.title : issue.title}</h1>
        <p>{pull && <><a href={pull.url}>{issue.repo} pull request #{pull.number}</a>, a fix for </>}<a href={issue.url}>{pull ? `issue #${issue.number}` : `${issue.repo} #${issue.number}`}</a></p>
        {running && (
          <div className="going">
            <ol className="phases" aria-label="Progress">
              {phases.map((name, i) => <li key={name} className={i < phase ? "past" : undefined} aria-current={i === phase ? "step" : undefined}>{name}</li>)}
            </ol>
            <p>{clock(seconds)} so far. Most take 5 to 15 minutes, and 40 at the most. You can close this tab: the result will be at this address.</p>
          </div>
        )}
        <p role="status" className="sr">{running ? `Now: ${phases[phase]}` : check ? checked(check).title : a ? (READ_BY_HAND[id] ?? a.title) : trouble(run.problem)}</p>
        {error && <p role="alert">{error}</p>}
      </div>
      {!running && (
        <section className="result" aria-labelledby="answer">
          {check ? <Checked check={check} seconds={run.seconds} /> : outcome && a ? (
            <>
              <div>
                <h2 id="answer" className={a.good && !READ_BY_HAND[id] ? "good" : undefined}>{READ_BY_HAND[id] ? "It passed every check, but it is not right" : a.title}</h2>
                {READ_BY_HAND[id] && <p><strong>{READ_BY_HAND[id]}</strong></p>}
                {a.text && <p>{a.text}</p>}
                {outcome.summary && <Prose text={outcome.summary} />}
                {outcome.patch && <><h3>What was checked</h3><ul>{proof(outcome, events).map((line) => <li key={line}>{line}</li>)}</ul></>}
                {outcome.patch && (LIST_WITHDRAWN[id] ? <><h3>What else it changes</h3><p>{LIST_WITHDRAWN[id]}</p></> : <WhatElse found={outcome} />)}
                {outcome.patch && <p className="care"><strong>Read the change before you use it.</strong> These checks can miss things: in our small trial, one of four fixes that passed them was still wrong.</p>}
                <p className="aside">It took {clock(run.seconds)}. Nothing was posted to GitHub.</p>
              </div>
              <div>
                {outcome.patch && <Patch text={outcome.patch} name={`${issue.repo.split("/")[1]}-${issue.number}.patch`} />}
                {outcome.test && <details open={!outcome.patch}><summary>The test that shows the bug</summary><Code text={outcome.test} /></details>}
              </div>
            </>
          ) : (
            <div><h2 id="answer">Stopped before it finished</h2><p>{trouble(run.problem)}</p></div>
          )}
        </section>
      )}
      {shown && <>{!running && <h2 className="how">How it went</h2>}<Player run={shown} live={running} /></>}
    </>
  );
}

function WhatElse({ found }: { found: Beside }) {
  const said = beside(found);
  if (!said) return null;
  return (
    <>
      <h3>What else it changes</h3><p>{said}</p>
      {!!found.changes?.length && (
        <ul className="beside">{found.changes.map((c) => (
          <li key={c.call}><code>{c.call}</code><dl><dt>Before</dt><dd><code>{c.before}</code></dd><dt>Now</dt><dd><code>{c.after}</code></dd></dl></li>
        ))}</ul>
      )}
    </>
  );
}

function Checked({ check, seconds }: { check: Check; seconds: number }) {
  const { title, text } = checked(check);
  return (
    <>
      <div>
        <h2 id="answer">{title}</h2>
        <p>{text || check.reason}</p>
        <h3>What was checked</h3>
        <ul>
          {check.exams.map((e) => <li key={e.n}>Test {e.n}, written without seeing the fix, {e.ok ? "passes" : "still fails"} with it.</li>)}
          <li>{check.broke.length ? `${check.broke.length} of the project's tests broke.` : `The project's ${check.baseline_passed.toLocaleString("en")} passing tests were run again, and none broke.`}</li>
          {check.review.length > 0 && <li>{check.review.length} older tests fail, but the fix also rewrites them, so a person should look.</li>}
          {check.notes.map((n) => <li key={n}>{n}</li>)}
        </ul>
        <WhatElse found={check} />
        <p className="care"><strong>This is an experiment.</strong> In our trial it passed 4 of 5 wrong fixes that looked finished, so do not merge on its word alone.</p>
        <p className="aside">It took {clock(seconds)}. Nothing was posted to GitHub.</p>
      </div>
      <div>
        {check.broke.length > 0 && <><h3>Worked before, fails now</h3><Code text={check.broke.join("\n")} max={20} />{check.detail && <Code text={check.detail} max={30} />}</>}
        {check.exams.map((e) => (
          <details key={e.n} open={!e.ok}><summary>Test {e.n}</summary><Code text={e.code} />{e.after && <><p>Why it still fails:</p><Code text={e.after} max={30} /></>}</details>
        ))}
      </div>
    </>
  );
}

function Patch({ text, name }: { text: string; name: string }) {
  const [said, setSaid] = useState("");
  async function copy() {
    try { await navigator.clipboard.writeText(text); setSaid("Copied"); } catch { setSaid("Your browser blocked copying. Use Download."); }
  }
  function download() {
    const url = URL.createObjectURL(new Blob([text], { type: "text/x-patch" }));
    Object.assign(document.createElement("a"), { href: url, download: name }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <figure>
      <figcaption>The fix</figcaption>
      <Diff text={text} />
      <div className="take">
        <button type="button" onClick={copy}>Copy the fix</button>
        <button type="button" onClick={download}>Download the fix</button>
        <span role="status">{said}</span>
      </div>
      <p className="aside">To apply it, run <code>git apply {name}</code> in the project&apos;s folder.</p>
    </figure>
  );
}
