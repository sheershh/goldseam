/** The one description of what the bowl should look like. Pages write it, the 3D scene eases towards it. */
import { useSyncExternalStore } from "react";

export type Pose = {
  seed: number;
  /** 0 is whole, 1 is fully apart. */
  spread: number;
  /** How far gold has run through the cracks, 0 to 1. */
  flow: number;
  /** Shards the agent has read, by rank of size. */
  read: number[];
  /** Shard the agent is on now. */
  target: number | null;
  /** Shard holding the bug, once it is being edited. */
  bug: number | null;
  /** Changes whenever the agent acts; each change lets a drop fall. */
  pulse: number;
  /** Placement on screen, in fractions of the view. */
  x: number;
  y: number;
  size: number;
  blob: boolean;
  /** A posed picture for the shelf: no pool, no drift. */
  still: boolean;
};

export const REST: Pose = {
  seed: 1, spread: 1, flow: 0, read: [], target: null, bug: null, pulse: 0, x: 0.2, y: 0, size: 1, blob: true, still: false,
};

let pose: Pose = REST;
const listeners = new Set<() => void>();
export const getPose = () => pose;
export function setPose(next: Partial<Pose>) {
  pose = { ...pose, ...next };
  listeners.forEach((f) => f());
}
const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => void listeners.delete(f);
};
export const useSeed = () => useSyncExternalStore(subscribe, () => pose.seed, () => REST.seed);
