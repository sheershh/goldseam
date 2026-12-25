import * as THREE from "three";
import type { Mesh } from "@/lib/fracture";

export const FLOOR = -1.02;
export const DROPS = 12;
export const damp = THREE.MathUtils.damp;
export const calm = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** What the parts of the scene tell each other each frame. */
export type Shared = {
  group: THREE.Group;
  shardAt: THREE.Vector3[];
  drops: THREE.Vector4[];
  next: number;
  flow: number;
  dusk: { value: number };
  /** Heat of the gold now running, and the flash when the last crack fills. */
  heat: number;
  flash: number;
  /** Where the bowl was struck, in the bowl's own space. */
  blow: THREE.Vector3;
  /** The visitor's light, in view space. */
  lamp: { value: THREE.Vector3 };
  pouring: boolean;
  focus: number;
  floor: number;
  /** Seam points sorted by when gold reaches them, for sparks. */
  seam: { at: Float32Array; dist: Float32Array };
};
export const makeShared = (): Shared => ({
  group: new THREE.Group(), shardAt: [], next: 0, flow: 0, dusk: { value: 0 }, heat: 0, flash: 0, blow: new THREE.Vector3(), lamp: { value: new THREE.Vector3(0, 0, -5) },
  pouring: false, focus: 0, floor: FLOOR, seam: { at: new Float32Array(), dist: new Float32Array() },
  drops: Array.from({ length: DROPS }, () => new THREE.Vector4(0, 0, -99, 0)),
});

export function drop(s: Shared, x: number, z: number, t: number, force: number) {
  s.drops[s.next].set(x, z, t, force);
  s.next = (s.next + 1) % DROPS;
}

export function geometry(m: Mesh) {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(m.position, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(m.normal, 3));
  g.setIndex(new THREE.BufferAttribute(m.index, 1));
  return g;
}

/** Where a shard floats when the bowl is `apart`. Used by the live bowl and the finished ones alike. */
export function placeShard(node: THREE.Object3D, center: THREE.Vector3, out: THREE.Vector3, rank: number, apart: number, extra = 0, turn = 1) {
  node.position.copy(center).addScaledVector(out, apart * (0.5 + 0.28 * Math.sin(rank * 5.3)) + extra);
  const k = apart * 0.55 * turn;
  node.rotation.set(Math.sin(rank * 12.9) * k, Math.sin(rank * 78.2) * k, Math.sin(rank * 37.7) * k);
}
