/** The one description of what the 3D world should look like. Pages write it, the scene eases towards it. */
import { useSyncExternalStore } from "react";
import type { Etch } from "./run";

export type Pose = {
  seed: number;
  /** 0 is whole, 1 is fully apart. */
  spread: number;
  /** How far gold has run through the cracks, 0 to 1. */
  flow: number;
  /** Shards the agent has read. */
  read: number[];
  /** Shard the agent is on now. */
  target: number | null;
  /** Shard holding the bug, once it is known. */
  bug: number | null;
  /** Changes whenever the agent acts; each change lets a drop fall. */
  pulse: number;
  /** Placement on screen, in fractions of the view. */
  x: number;
  y: number;
  size: number;
  /** 0 is daylight, 1 is the kiln at night, where gold is the only thing that shines. */
  dusk: number;
  /** Shard to turn towards the viewer, or "blow" for the point where the bowl was struck. */
  face: number | "blow" | null;
  /** How far the camera has moved in on that shard. */
  focus: number;
  /** Position along the row of finished bowls, or -1 when only one bowl is shown. */
  gallery: number;
  /** Tips the bowl towards the viewer, to show the inside. */
  lean: number;
  /** Which stop of the replay is on screen, or -1 outside it. */
  moment: number;
  /** A posed picture for browsers without 3D: no pool, no drift. */
  still: boolean;
};

export const REST: Pose = {
  seed: 1, spread: 1, flow: 0, read: [], target: null, bug: null, pulse: 0, x: 0.2, y: 0, size: 1,
  dusk: 1, face: null, focus: 0, gallery: -1, lean: 0, moment: -1, still: false,
};
export type Exhibit = { seed: number; spread: number; flow: number; bug: number | null };

let pose: Pose = REST;
let etch: Etch[] = [];
let exhibits: Exhibit[] = [];
/** What the visitor has done to the bowl on the first screen. */
export type Act = "whole" | "broken" | "mended";
let act: Act = "whole";
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((f) => f());
export const getPose = () => pose;
export function setPose(next: Partial<Pose>) {
  pose = { ...pose, ...next };
  if (typeof document !== "undefined") document.body.dataset.mood = pose.gallery >= 0 ? "gallery" : "night";
  tell();
}
export const getAct = () => act;
export function setAct(next: Act) { act = next; tell(); }
export function setEtch(next: Etch[]) { etch = next; tell(); }
export function setExhibits(next: Exhibit[]) { exhibits = next; tell(); }
const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => void listeners.delete(f);
};
const none: never[] = [];
export const useSeed = () => useSyncExternalStore(subscribe, () => pose.seed, () => REST.seed);
export const useEtch = () => useSyncExternalStore(subscribe, () => etch, () => none);
export const useExhibits = () => useSyncExternalStore(subscribe, () => exhibits, () => none);
export const useAct = () => useSyncExternalStore(subscribe, () => act, () => "whole" as Act);
export const useMoment = () => useSyncExternalStore(subscribe, () => Math.max(0, pose.moment), () => 0);
export const useGalleryIndex = () => useSyncExternalStore(subscribe, () => Math.max(0, Math.round(pose.gallery)), () => 0);
