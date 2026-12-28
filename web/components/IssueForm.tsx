"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { Summary } from "@/lib/run";

const LINK = /^(?:https?:\/\/)?(?:www\.)?github\.com\/([\w.-]+\/[\w.-]+)\/issues\/(\d+)/;

type Run = Pick<Summary, "id" | "repo" | "number">;

export default function IssueForm({ runs, live, examples }: { runs: Run[]; live: boolean; examples: Run[] }) {
  const [url, setUrl] = useState("");
  const [note, setNote] = useState<{ text: string; command?: string } | null>(null);
  const router = useRouter();
  function submit(e: React.FormEvent) {
    e.preventDefault();
    const m = url.trim().match(LINK);
    if (!m) return setNote({ text: "That is not an issue link. It should look like github.com/owner/repo/issues/123." });
    const known = runs.find((r) => r.repo.toLowerCase() === m[1].toLowerCase() && r.number === Number(m[2]));
    if (known) return router.push(`/runs/${known.id}`);
    if (live) return router.push(`/live?issue=${encodeURIComponent(`https://github.com/${m[1]}/issues/${m[2]}`)}`);
    setNote({
      text: "This free site can only play back recorded runs, and that issue is not one of them. Goldseam can work on it from your own computer:",
      command: `uv run goldseam --sandbox docker fix https://github.com/${m[1]}/issues/${m[2]}`,
    });
  }
  return (
    <form className="ask" onSubmit={submit} noValidate>
      <label htmlFor="issue">Try it on a bug</label>
      <div className="ask-row">
        <input id="issue" type="url" inputMode="url" autoComplete="off" spellCheck={false} value={url} aria-describedby="issue-note"
          placeholder="Paste a GitHub issue link" onChange={(e) => { setUrl(e.target.value); setNote(null); }} />
        <button type="submit">{live ? "Fix this bug" : "Try this bug"}</button>
      </div>
      <p className="eg">
        Or see a real one: {examples.map((r, i) => <span key={r.id}>{i > 0 && ", "}<Link href={`/runs/${r.id}`}>{r.repo.split("/")[1]} #{r.number}</Link></span>)}
      </p>
      <div id="issue-note" role="status" className="ask-note">
        {note && <><p>{note.text}</p>{note.command && <><code>{note.command}</code><a href="https://github.com/sheershh/goldseam#readme">How to set it up</a></>}</>}
      </div>
    </form>
  );
}
