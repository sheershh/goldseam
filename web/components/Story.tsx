"use client";
import { useEffect, useRef, type ReactNode } from "react";
import type { Etch } from "@/lib/run";
import { REST, setEtch, setExhibits, setPose, type Exhibit, type Pose } from "@/lib/stage";

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (x: number) => Math.min(Math.max(x, 0), 1);

/** Ties the 3D world to the scroll position. The last scene is the walk past every recorded bowl. */
export default function Story({ seed, children, poses, etch, exhibits }: { seed: number; children: ReactNode; poses: Partial<Pose>[]; etch: Etch[]; exhibits: Exhibit[] }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { setEtch(etch); setExhibits(exhibits); return () => setExhibits([]); }, [etch, exhibits]);
  useEffect(() => {
    const parts = [...(ref.current?.querySelectorAll<HTMLElement>("[data-scene]") ?? [])];
    const full = poses.map((p) => ({ ...REST, ...p }));
    let now = -1, pulse = 0, queued = 0;
    const pick = () => {
      queued = 0;
      const h = window.innerHeight;
      // How far the next section has come up the screen, from 0 (not yet) to 1 (at the top).
      let at = 0;
      parts.slice(1).forEach((p) => { at += clamp((h * 0.9 - p.getBoundingClientRect().top) / (h * 0.8)); });
      const i = Math.min(Math.floor(at), full.length - 1), next = full[Math.min(i + 1, full.length - 1)], t = at - i;
      const near = Math.min(at < 0.3 ? 0 : Math.max(1, Math.round(at)), full.length - 1);
      if (near !== now) { now = near; pulse++; }
      const a = full[i], b = full[near];
      let gallery = -1;
      if (near === full.length - 1) {
        const box = parts.at(-1)!.getBoundingClientRect(), way = clamp(-box.top / Math.max(1, box.height - h)) * exhibits.length;
        // Each bowl is held in front for a while before the next one takes its place.
        const whole = Math.floor(way), part = clamp((way - whole - 0.25) / 0.5);
        gallery = whole + part * part * (3 - 2 * part);
      }
      setPose({ ...b, seed, pulse, gallery, spread: mix(a.spread, next.spread, t), x: mix(a.x, next.x, t), y: mix(a.y, next.y, t), size: mix(a.size, next.size, t) });
    };
    const ask = () => { queued ||= requestAnimationFrame(pick); };
    pick();
    window.addEventListener("scroll", ask, { passive: true });
    window.addEventListener("resize", ask);
    return () => { cancelAnimationFrame(queued); window.removeEventListener("scroll", ask); window.removeEventListener("resize", ask); };
  }, [poses, seed, exhibits]);
  return <div ref={ref}>{children}</div>;
}
