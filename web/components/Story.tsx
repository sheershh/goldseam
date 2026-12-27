"use client";
import { useEffect, useRef, type ReactNode } from "react";
import type { Etch } from "@/lib/run";
import { getAct, REST, setEtch, setExhibits, setPose, useAct, type Act, type Exhibit, type Pose } from "@/lib/stage";

const clamp = (x: number) => Math.min(Math.max(x, 0), 1);
const HERO: Record<Act, Partial<Pose>> = { whole: { spread: 0, flow: 0 }, broken: { spread: 0.8, flow: 0 }, mended: { spread: 0, flow: 1 } };

/** Ties the 3D world to the scroll position: the bowl to break, the replay of one repair, then the walk past every bowl. */
export default function Story({ seed, children, poses, etch, exhibits }: { seed: number; children: ReactNode; poses: Partial<Pose>[]; etch: Etch[]; exhibits: Exhibit[] }) {
  const ref = useRef<HTMLDivElement>(null), act = useAct();
  useEffect(() => { setEtch(etch); setExhibits(exhibits); return () => setExhibits([]); }, [etch, exhibits]);
  useEffect(() => {
    const root = ref.current!, find = (name: string) => root.querySelector<HTMLElement>(`[data-scene="${name}"]`);
    const replay = find("replay");
    let now = "", pulse = 0, queued = 0;
    const pick = () => {
      queued = 0;
      const h = window.innerHeight, r = replay!.getBoundingClientRect(), s = find("shelf")?.getBoundingClientRect(); // only there while the bowls are open
      const base = { ...REST, seed };
      let key = "hero", next: Partial<Pose> = { ...HERO[getAct()], x: 0.235, y: 0.03, size: 1.08, lean: 0.5 };
      if (s && s.top < h * 0.5) {
        const way = clamp(-s.top / Math.max(1, s.height - h)) * exhibits.length;
        // Each bowl is held in front for a while before the next one takes its place.
        const whole = Math.floor(way), part = clamp((way - whole - 0.25) / 0.5);
        key = "shelf";
        next = { spread: 0, flow: 1, x: 0, y: 0.03, size: 0.95, lean: 0.22, gallery: whole + part * part * (3 - 2 * part) };
      } else if (r.top < h * 0.5) {
        const moment = Math.min(poses.length - 1, Math.floor(clamp(-r.top / Math.max(1, r.height - h)) * poses.length));
        key = `replay ${moment}`;
        next = { ...poses[moment], moment };
      }
      if (key !== now) { now = key; pulse++; }
      setPose({ ...base, ...next, pulse });
    };
    const ask = () => { queued ||= requestAnimationFrame(pick); };
    pick();
    window.addEventListener("scroll", ask, { passive: true });
    window.addEventListener("resize", ask);
    return () => { cancelAnimationFrame(queued); window.removeEventListener("scroll", ask); window.removeEventListener("resize", ask); };
  }, [poses, seed, exhibits, act]);
  return <div ref={ref}>{children}</div>;
}
