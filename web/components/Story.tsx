"use client";
import { useEffect, useRef, type ReactNode } from "react";
import { REST, setPose, type Pose } from "@/lib/stage";

const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** Ties the bowl to the scroll position: it holds still while a section is read and moves between sections. */
export default function Story({ seed, children, poses }: { seed: number; children: ReactNode; poses: Partial<Pose>[] }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const parts = [...(ref.current?.querySelectorAll<HTMLElement>("[data-scene]") ?? [])];
    const full = poses.map((p) => ({ ...REST, ...p }));
    let now = -1, pulse = 0, queued = 0;
    const pick = () => {
      queued = 0;
      const h = window.innerHeight;
      // How far the next section has come up the screen, from 0 (not yet) to 1 (at the top).
      let at = 0;
      parts.slice(1).forEach((p) => { at += Math.min(Math.max((h * 0.9 - p.getBoundingClientRect().top) / (h * 0.8), 0), 1); });
      const i = Math.min(Math.floor(at), full.length - 1), next = full[Math.min(i + 1, full.length - 1)], t = at - i;
      const near = Math.round(at);
      if (near !== now) { now = near; pulse++; }
      const a = full[i], b = full[Math.min(near, full.length - 1)];
      setPose({ ...b, seed, pulse, spread: mix(a.spread, next.spread, t), x: mix(a.x, next.x, t), y: mix(a.y, next.y, t), size: mix(a.size, next.size, t) });
    };
    const ask = () => { queued ||= requestAnimationFrame(pick); };
    pick();
    window.addEventListener("scroll", ask, { passive: true });
    window.addEventListener("resize", ask);
    return () => { cancelAnimationFrame(queued); window.removeEventListener("scroll", ask); window.removeEventListener("resize", ask); };
  }, [poses, seed]);
  return <div ref={ref}>{children}</div>;
}
