"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { Summary } from "@/lib/run";

const LINK = /^(?:https?:\/\/)?(?:www\.)?github\.com\/([\w.-]+\/[\w.-]+)\/issues\/(\d+)/;

export default function IssueForm({ runs, live }: { runs: Pick<Summary, "id" | "repo" | "number">[]; live: boolean }) {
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
      text: "This site plays back recorded runs, and that issue is not one of them. To run the agent on it yourself:",
      command: `uv run goldseam fix https://github.com/${m[1]}/issues/${m[2]}`,
    });
  }
  return (
    <form className="ask" onSubmit={submit} noValidate>
      <label htmlFor="issue">GitHub issue link</label>
      <div className="ask-row">
        <input id="issue" type="url" inputMode="url" autoComplete="off" spellCheck={false} value={url} aria-describedby="issue-note"
          placeholder="github.com/owner/repo/issues/123" onChange={(e) => { setUrl(e.target.value); setNote(null); }} />
        <button type="submit">Open issue</button>
      </div>
      <div id="issue-note" role="status" className="ask-note">
        {note && <><p>{note.text}</p>{note.command && <code>{note.command}</code>}</>}
      </div>
    </form>
  );
}
