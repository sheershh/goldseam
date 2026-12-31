"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { parseIssue, parsePull } from "@/lib/link";
import type { Summary } from "@/lib/run";
import FindBug from "./FindBug";

type Run = Pick<Summary, "id" | "repo" | "number">;
const KEY = "goldseam-owner";

export default function IssueForm({ runs, examples }: { runs: Run[]; examples: Run[] }) {
  const [url, setUrl] = useState("");
  const [note, setNote] = useState("");
  const [closed, setClosed] = useState(false);
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  useEffect(() => {
    // The private link carries its key after the #, which browsers never send to a server.
    const key = location.hash.match(/^#key=([\w-]+)$/)?.[1];
    if (!key) return;
    try { localStorage.setItem(KEY, key); } catch { /* private browsing */ }
    history.replaceState(null, "", location.pathname);
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setClosed(false);
    const issue = parseIssue(url);
    if (!issue && !parsePull(url)) return setNote("That is not an issue or pull request link. It should look like github.com/owner/repo/issues/123.");
    const known = issue && runs.find((r) => r.repo.toLowerCase() === issue.repo.toLowerCase() && r.number === issue.number);
    if (known) return router.push(`/runs/${known.id}`);
    setBusy(true); setNote(issue ? "Looking at the issue." : "Looking at the pull request.");
    try {
      let key = "";
      try { key = localStorage.getItem(KEY) ?? ""; } catch { /* private browsing */ }
      const res = await fetch("/api/runs", { method: "POST", headers: { "content-type": "application/json", ...(key && { "x-owner-key": key }) }, body: JSON.stringify({ url }) });
      const got = await res.json();
      if (got.id) return router.push(`/live/${got.id}`);
      setNote(got.error); setClosed(Boolean(got.closed));
    } catch { setNote("The site could not be reached. Check your connection and try again."); }
    setBusy(false);
  }
  function pick(link: string) {
    setUrl(link); setClosed(false); setNote("Ready. Press Fix this bug to start.");
    document.getElementById("issue")?.focus();
  }
  return (
    <form className="ask" onSubmit={submit} noValidate>
      <label htmlFor="issue">Try it on a bug</label>
      <div className="ask-row">
        <input id="issue" type="url" inputMode="url" autoComplete="off" spellCheck={false} value={url} aria-describedby="issue-note issue-help"
          placeholder="Paste a GitHub issue link" onChange={(e) => { setUrl(e.target.value); setNote(""); }} />
        <button type="submit" aria-disabled={busy}>{busy ? "Starting" : parsePull(url) ? "Check this fix" : "Fix this bug"}</button>
      </div>
      <div id="issue-note" role="status" className="ask-note">
        {note && <p>{note}{closed && <> Meanwhile, you can <a href="#runs">watch a recorded one</a>.</>}</p>}
      </div>
      <p className="eg" id="issue-help">
        Small Python projects work best. It takes minutes, and not every bug gets fixed.
        {" "}See a finished one: {examples.map((r, i) => <span key={r.id}>{i > 0 && ", "}<Link href={`/runs/${r.id}`}>{r.repo.split("/")[1]} #{r.number}</Link></span>)}
      </p>
      <p className="eg">Paste a pull request link instead to check somebody else&apos;s fix. That part is an experiment.</p>
      <FindBug onPick={pick} />
    </form>
  );
}
