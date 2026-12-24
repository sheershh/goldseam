"use client";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import type { Run, RunEvent } from "@/lib/run";
import Player from "./Player";

/** Follows a run as it happens. Uses the same player as the recordings, so both tell the same story. */
export default function Live() {
  const issue = useSearchParams().get("issue") ?? "";
  const [events, setEvents] = useState<RunEvent[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!issue) { setError("No issue was given. Start from the front page."); return; }
    const source = new EventSource(`/api/live?issue=${encodeURIComponent(issue)}`);
    source.onmessage = (m) => {
      const e = JSON.parse(m.data);
      if (e.kind === "problem") { setError(e.text); source.close(); return; }
      setEvents((all) => [...all, e]);
      if (e.kind === "verdict") source.close();
    };
    source.onerror = () => { source.close(); setError((now) => now || "The connection to the agent was lost. Check that goldseam serve is running, then reload."); };
    return () => source.close();
  }, [issue]);
  const first = events[0] as (RunEvent & { repo?: string; number?: number; title?: string; body?: string; url?: string }) | undefined;
  const end = events.find((e) => e.kind === "verdict");
  const run = first && ({
    id: `${first.repo}-${first.number}`, repo: first.repo, number: first.number, title: first.title, body: first.body, url: first.url,
    verdict: end?.verdict ?? "unproven", judge: null, events,
  } as unknown as Run);
  return (
    <>
      <div className="run-head"><h1>{first?.title ?? "Fetching the issue"}</h1>{first && <p><a href={first.url}>{first.repo} #{first.number}</a></p>}</div>
      {error && <p className="wrap" role="alert">{error}</p>}
      {run && <Player run={run} live />}
    </>
  );
}
