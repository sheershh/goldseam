"use client";
import { useEffect, useRef, type ReactNode } from "react";
import { setPose, type Pose } from "@/lib/stage";

/** Sets the bowl to match whichever section is in the middle of the screen. */
export default function Story({ seed, children, poses }: { seed: number; children: ReactNode; poses: Partial<Pose>[] }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const parts = [...(ref.current?.querySelectorAll<HTMLElement>("[data-scene]") ?? [])];
    let now = -1;
    const pick = () => {
      const line = window.innerHeight * 0.55;
      let i = 0;
      parts.forEach((p, n) => { if (p.getBoundingClientRect().top < line) i = n; });
      if (i !== now) { now = i; setPose({ blob: true, size: 1, y: 0, x: 0.2, flow: 0, read: [], target: null, bug: null, ...poses[i], seed, pulse: Date.now() }); }
    };
    pick();
    window.addEventListener("scroll", pick, { passive: true });
    window.addEventListener("resize", pick);
    return () => { window.removeEventListener("scroll", pick); window.removeEventListener("resize", pick); };
  }, [poses, seed]);
  return <div ref={ref}>{children}</div>;
}
