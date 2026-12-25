"use client";
import { useRef } from "react";
import type { Moment } from "@/lib/moments";
import { clock } from "@/lib/run";
import { useMoment } from "@/lib/stage";
import { Code, Diff } from "./Code";

/** One real repair, played by scrolling. The strip below it lists the stops, rejected repairs included. */
export default function Replay({ moments, total, name }: { moments: Moment[]; total: number; name: string }) {
  const now = useMoment(), ref = useRef<HTMLElement>(null);
  const go = (i: number) => {
    const s = ref.current!;
    window.scrollTo({ top: s.getBoundingClientRect().top + window.scrollY + (s.offsetHeight - window.innerHeight) * ((i + 0.5) / moments.length) });
  };
  return (
    <section className="replay" id="replay" data-scene="replay" ref={ref} style={{ "--n": moments.length } as React.CSSProperties} aria-label={`How ${name} was repaired`}>
      <div className="frame">
        <div className="moments">
          {moments.map((m, i) => (
            <article key={m.i} className={`${m.tone}${i === now ? " here" : ""}`} aria-hidden={i !== now} inert={i !== now}>
              <h2>{m.title}</h2>
              <p>{m.note}</p>
              {m.diff ? <Diff text={m.diff} /> : m.code ? <Code text={m.code} max={16} /> : null}
            </article>
          ))}
        </div>
        <div className="strip">
          <span>{name}</span>
          <ol>
            {moments.map((m, i) => (
              <li key={m.i} className={m.tone} >
                <button type="button" aria-label={`${m.title}, at ${clock(m.t)}`} aria-current={i === now ? "step" : undefined} onClick={() => go(i)} />
              </li>
            ))}
          </ol>
          <span>{clock(moments[now].t)} of {clock(total)}</span>
        </div>
      </div>
    </section>
  );
}
