"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { clock, conclusion, type Summary } from "@/lib/run";
import { useGalleryIndex } from "@/lib/stage";

/** Closed until the visitor asks for it. With 3D, scrolling walks past the bowls and names the one in front. Without it, this is a plain grid of pictures. */
export default function Shelf({ runs, title }: { runs: Summary[]; title: string }) {
  const now = useGalleryIndex(), ref = useRef<HTMLElement>(null);
  const [open, setOpen] = useState(false), used = useRef(false), toggle = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!used.current) return;
    // The page has just grown or shrunk, so start again from the top of this section.
    window.scrollTo({ top: ref.current!.getBoundingClientRect().top + window.scrollY, behavior: "instant" });
    toggle.current?.focus({ preventScroll: true });
    window.dispatchEvent(new Event("scroll"));
  }, [open]);
  const flip = () => { used.current = true; setOpen(!open); };
  const go = (i: number) => {
    const s = ref.current;
    if (!s || !document.body.dataset.gl) return;
    const top = s.getBoundingClientRect().top + window.scrollY;
    window.scrollTo({ top: top + (s.offsetHeight - window.innerHeight) * (i / Math.max(1, runs.length - 1)) });
  };
  if (!open) return (
    <section className="shelf shut" id="runs" ref={ref}>
      <h2>{title}</h2>
      <p>Each bug is kept as a bowl. Gold seams mean Goldseam fixed it. A bowl still in pieces means it could not.</p>
      <button type="button" ref={toggle} onClick={flip}>See all {runs.length} bowls</button>
    </section>
  );
  return (
    <section className="shelf" id="runs" data-scene="shelf" ref={ref} style={{ "--n": runs.length } as React.CSSProperties}>
      <div className="walk">
        <div className="walk-top"><h2>{title}</h2><button type="button" ref={toggle} onClick={flip}>Close the bowls</button></div>
        <ul className="bowls">
          {runs.map((r, i) => {
            const c = conclusion(r);
            return (
              <li key={r.id} className={i === now ? "here" : undefined}>
                <Link href={`/runs/${r.id}`} onFocus={(e) => { if (i !== now && e.currentTarget.matches(":focus-visible")) go(i); }}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`/bowls/${r.id}.webp`} alt="" width={360} height={300} loading="lazy" />
                  <span className="name">{r.repo.split("/")[1]} #{r.number}</span>
                  <span className="title">{r.title.replaceAll("`", "")}</span>
                  <span className={c.mended ? "state good" : "state"}>{c.label}</span>
                  <span className="facts">{`${r.attempts} ${r.attempts === 1 ? "attempt" : "attempts"} in ${clock(r.seconds)}`}</span>
                </Link>
              </li>
            );
          })}
        </ul>
        <div className="steps">
          <button type="button" disabled={now === 0} onClick={() => go(now - 1)}>Previous</button>
          <span>{now + 1} of {runs.length}</span>
          <button type="button" disabled={now === runs.length - 1} onClick={() => go(now + 1)}>Next</button>
        </div>
      </div>
    </section>
  );
}
