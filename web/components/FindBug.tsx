"use client";
import { useState } from "react";
import type { Bug } from "@/lib/bugs";

const SHOWN = 3;

/** For a visitor with nothing to paste. Choosing a bug only fills the box, so nobody starts a repair by accident. */
export default function FindBug({ onPick }: { onPick: (url: string) => void }) {
  const [bugs, setBugs] = useState<Bug[] | null>(null);
  const [from, setFrom] = useState(0);
  const [note, setNote] = useState("");

  async function open() {
    if (note === "Looking") return;
    setNote("Looking");
    try {
      const got: Bug[] = (await (await fetch("/api/bugs")).json()).bugs;
      if (!got.length) throw new Error("none");
      setBugs(got); setNote("");
    } catch { setNote("There are no suggestions right now. Any issue link from a small Python project will do."); }
  }
  if (!bugs) return (
    <div className="find">
      <button type="button" className="plain" onClick={open}>No bug in mind? Find me one</button>
      <p role="status">{note}</p>
    </div>
  );
  const page = Array.from({ length: Math.min(SHOWN, bugs.length) }, (_, i) => bugs[(from + i) % bugs.length]);
  return (
    <section className="find" aria-label="Open bugs you could try">
      <ul>
        {page.map((b) => (
          <li key={b.url}>
            <div><a href={b.url} target="_blank" rel="noreferrer">{b.title.replaceAll("`", "")}</a><p>{b.repo} #{b.number}. {b.why}</p></div>
            <button type="button" onClick={() => onPick(b.url)} aria-label={`Use ${b.repo} number ${b.number}`}>Use this one</button>
          </li>
        ))}
      </ul>
      <p>Picked once a day by simple rules. Someone may already be working on them.{" "}
        {bugs.length > SHOWN && <button type="button" className="plain" onClick={() => setFrom((from + SHOWN) % bugs.length)}>Show me others</button>}
      </p>
    </section>
  );
}
