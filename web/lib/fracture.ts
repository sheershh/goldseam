/**
 * Builds a tea bowl that has been broken, as real geometry.
 *
 * The bowl is a map from a flat disc to a curved shell. Breaking the disc into Voronoi
 * cells and pushing every point through the same map gives shards that fit together
 * exactly, with no mesh booleans. The cracks between cells become the gold seams.
 */
import { Delaunay } from "d3-delaunay";

export type V2 = [number, number];
type V3 = [number, number, number];

export type Shard = {
  glaze: Mesh;
  clay: Mesh;
  /** Middle of the shard on the assembled bowl. */
  center: V3;
  /** Direction the shard flies when the bowl comes apart. */
  out: V3;
  area: number;
};
export type Mesh = { position: Float32Array; normal: Float32Array; index: Uint32Array };
export type Seam = Mesh & { offset: Float32Array; dist: Float32Array };
export type Bowl = { shards: Shard[]; seam: Seam; impact: V3 };

export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hash(text: string) {
  let h = 2166136261;
  for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}

// Profile of the wall from the centre of the base (s = 0) to the lip (s = 1): radius, height.
const PROFILE: V2[] = [[0, 0], [0.3, 0.0], [0.62, 0.05], [0.9, 0.25], [1.04, 0.56], [1.09, 0.88], [1.07, 1.16]];
const THICK = 0.085;

function profile(s: number): V2 {
  const x = Math.min(Math.max(s, 0), 1) * (PROFILE.length - 1);
  const i = Math.min(Math.floor(x), PROFILE.length - 2);
  const t = x - i;
  const p = (k: number) => PROFILE[Math.min(Math.max(k, 0), PROFILE.length - 1)];
  const [a, b, c, d] = [p(i - 1), p(i), p(i + 1), p(i + 2)];
  const f = (n: 0 | 1) =>
    0.5 * (2 * b[n] + (c[n] - a[n]) * t + (2 * a[n] - 5 * b[n] + 4 * c[n] - d[n]) * t * t +
      (3 * b[n] - a[n] - 3 * c[n] + d[n]) * t * t * t);
  return [f(0), f(1)];
}

/** Smooth, seedable wobble used for the hand-made shape and for ragged cracks. */
function wobble(x: number, y: number, k: number) {
  return (
    Math.sin(x * 5.1 + k * 1.7 + Math.sin(y * 3.7 + k)) * 0.5 +
    Math.sin(y * 9.3 - k * 2.3 + Math.sin(x * 7.9 - k)) * 0.3 +
    Math.sin((x + y) * 19.7 + k * 3.1) * 0.12 +
    Math.sin((x - y) * 37.1 + k * 0.7) * 0.05
  );
}

export function makeSurface(seed: number) {
  const k = (seed % 1000) / 37;
  const warp = ([x, y]: V2): V2 => {
    const r = Math.hypot(x, y);
    const fade = Math.min(1, Math.max(0, (1 - r) / 0.08));
    const amp = 0.05 * fade * fade * (3 - 2 * fade);
    return [x + wobble(x, y, k) * amp, y + wobble(y + 4, x - 2, k + 5) * amp];
  };
  const at = (p: V2, depth: number): V3 => {
    const [x, y] = warp(p);
    const r = Math.min(Math.hypot(x, y), 1);
    const [ca, sa] = r < 1e-6 ? [1, 0] : [x / Math.hypot(x, y), y / Math.hypot(x, y)];
    const [pr, ph] = profile(r);
    const [qr, qh] = profile(Math.min(r + 0.01, 1));
    const [or, oh] = profile(Math.max(r - 0.01, 0));
    const len = Math.hypot(qr - or, qh - oh) || 1;
    // Outward normal of the profile, then step inwards by the wall thickness.
    const [nr, nh] = [(qh - oh) / len, -(qr - or) / len];
    const t = THICK * depth * (1 - 0.35 * r ** 6);
    const hand = 1 + 0.018 * r * Math.sin(Math.atan2(sa, ca) * 2 + k) + 0.012 * r * Math.sin(Math.atan2(sa, ca) * 3 - k);
    const lip = 0.035 * r ** 5 * Math.sin(Math.atan2(sa, ca) * 2 + k * 2);
    const rad = Math.max(pr - nr * t, 0) * hand;
    return [ca * rad, ph - nh * t + lip - 0.55, sa * rad];
  };
  const normal = (p: V2, depth: number): V3 => {
    const e = 0.006;
    const a = at([p[0] - e, p[1]], depth), b = at([p[0] + e, p[1]], depth);
    const c = at([p[0], p[1] - e], depth), d = at([p[0], p[1] + e], depth);
    const n = unit(cross(sub(b, a), sub(d, c)));
    return depth > 0.5 ? [-n[0], -n[1], -n[2]] : n;
  };
  return { at, normal };
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V3): V3 => {
  const l = Math.hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const key = (p: V2) => `${p[0].toFixed(5)},${p[1].toFixed(5)}`;
const mid = (a: V2, b: V2): V2 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

/** Clips a convex polygon to the unit circle, approximated by many straight cuts. */
export function clipToDisc(poly: V2[], sides = 96): V2[] {
  let out = poly;
  for (let i = 0; i < sides && out.length; i++) {
    const a = ((i + 0.5) / sides) * Math.PI * 2;
    const [nx, ny, d] = [Math.cos(a), Math.sin(a), Math.cos(Math.PI / sides)];
    const next: V2[] = [];
    out.forEach((p, j) => {
      const q = out[(j + 1) % out.length];
      const dp = p[0] * nx + p[1] * ny - d;
      const dq = q[0] * nx + q[1] * ny - d;
      if (dp <= 0) next.push(p);
      if (dp * dq < 0) {
        const t = dp / (dp - dq);
        next.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
      }
    });
    out = next;
  }
  return out.filter((p, i) => key(p) !== key(out[(i + 1) % out.length]));
}

/** Splits triangles until no edge is long. An edge is judged only by its ends, so neighbours always agree. */
function refine(poly: V2[], max: number) {
  const c: V2 = [poly.reduce((s, p) => s + p[0], 0) / poly.length, poly.reduce((s, p) => s + p[1], 0) / poly.length];
  let tris: [V2, V2, V2][] = poly.map((p, i) => [c, p, poly[(i + 1) % poly.length]]);
  const long = (a: V2, b: V2) => Math.hypot(a[0] - b[0], a[1] - b[1]) > max;
  for (let pass = 0; pass < 9; pass++) {
    let changed = false;
    const next: [V2, V2, V2][] = [];
    for (const [a, b, d] of tris) {
      const s = [long(a, b), long(b, d), long(d, a)];
      const n = s.filter(Boolean).length;
      if (!n) { next.push([a, b, d]); continue; }
      changed = true;
      const [ab, bd, da] = [mid(a, b), mid(b, d), mid(d, a)];
      if (n === 3) next.push([a, ab, da], [ab, b, bd], [da, bd, d], [ab, bd, da]);
      else if (n === 1) {
        if (s[0]) next.push([a, ab, d], [ab, b, d]);
        else if (s[1]) next.push([a, b, bd], [a, bd, d]);
        else next.push([a, b, da], [da, b, d]);
      } else if (!s[0]) next.push([d, da, bd], [da, a, bd], [a, b, bd]);
      else if (!s[1]) next.push([a, ab, da], [ab, b, da], [b, d, da]);
      else next.push([b, bd, ab], [bd, d, ab], [d, a, ab]);
    }
    tris = next;
    if (!changed) break;
  }
  return tris;
}

export function buildBowl(seed: number, count = 26, detail = 0.06): Bowl {
  const rand = rng(seed);
  const surface = makeSurface(seed);
  const angle = rand() * Math.PI * 2;
  const hit: V2 = [Math.cos(angle) * 0.72, Math.sin(angle) * 0.72];

  // A blow shatters what is near it into small pieces and leaves the far side in large ones.
  const seeds: V2[] = [];
  for (let tries = 0; seeds.length < count && tries < 6000; tries++) {
    const a = rand() * Math.PI * 2, r = Math.sqrt(rand()) * 0.97;
    const p: V2 = [Math.cos(a) * r, Math.sin(a) * r];
    const gap = 0.11 + 0.17 * Math.hypot(p[0] - hit[0], p[1] - hit[1]);
    if (seeds.every((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) > gap)) seeds.push(p);
  }
  const voronoi = Delaunay.from(seeds).voronoi([-1.2, -1.2, 1.2, 1.2]);
  const cells = seeds.map((_, i) => clipToDisc((voronoi.cellPolygon(i) ?? []).slice(0, -1) as V2[])).filter((c) => c.length > 2);
  const onRim = (p: V2) => Math.hypot(p[0], p[1]) > 0.9985;

  const shards = cells.map((cell) => buildShard(cell, surface, onRim, detail));
  const seam = buildSeam(cells, surface, onRim, hit, rand);
  return { shards, seam, impact: surface.at(hit, 0) };
}

type Surface = ReturnType<typeof makeSurface>;

function buildShard(cell: V2[], surface: Surface, onRim: (p: V2) => boolean, detail: number): Shard {
  const area2 = cell.reduce((s, p, i) => {
    const q = cell[(i + 1) % cell.length];
    return s + p[0] * q[1] - q[0] * p[1];
  }, 0);
  const tris = refine(area2 > 0 ? cell : [...cell].reverse(), detail);
  const ids = new Map<string, number>();
  const pts: V2[] = [];
  const id = (p: V2) => {
    const k = key(p);
    if (!ids.has(k)) { ids.set(k, pts.length); pts.push(p); }
    return ids.get(k)!;
  };
  const faces = tris.map((t) => t.map(id) as [number, number, number]);
  const edges = new Map<string, [number, number]>();
  for (const [a, b, c] of faces)
    for (const [p, q] of [[a, b], [b, c], [c, a]] as [number, number][]) {
      if (edges.has(`${q},${p}`)) edges.delete(`${q},${p}`);
      else edges.set(`${p},${q}`, [p, q]);
    }

  const n = pts.length;
  const glaze = new Builder();
  for (const depth of [0, 1]) for (const p of pts) glaze.add(surface.at(p, depth), surface.normal(p, depth));
  for (const [a, b, c] of faces) glaze.tri(a, b, c).tri(n + a, n + c, n + b);

  const clay = new Builder();
  for (const [a, b] of edges.values()) {
    const [p, q] = [pts[a], pts[b]];
    if (onRim(p) && onRim(q)) lip(glaze, surface, p, q);
    else {
      const steps = 3;
      const [p0, q0, p1] = [surface.at(p, 0), surface.at(q, 0), surface.at(p, 1)];
      const face = unit(cross(sub(p1, p0), sub(q0, p0)));
      const base = clay.count;
      for (let i = 0; i <= steps; i++) {
        clay.add(surface.at(p, i / steps), face);
        clay.add(surface.at(q, i / steps), face);
      }
      for (let i = 0; i < steps; i++) {
        const o = base + i * 2;
        clay.tri(o, o + 2, o + 1).tri(o + 1, o + 2, o + 3);
      }
    }
  }
  const c = cell.reduce<V2>((s, p) => [s[0] + p[0] / cell.length, s[1] + p[1] / cell.length], [0, 0]);
  const center = surface.at(c, 0.5);
  const nrm = surface.normal(c, 0);
  return { glaze: glaze.done(), clay: clay.done(), center, out: unit([nrm[0] + center[0] * 0.5, nrm[1] * 0.6 + 0.12, nrm[2] + center[2] * 0.5]), area: Math.abs(area2) / 2 };
}

/** Rounds the lip over between the outer and inner wall. */
function lip(out: Builder, surface: Surface, p: V2, q: V2) {
  const steps = 5;
  const base = out.count;
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI;
    for (const v of [p, q]) {
      const pos = surface.at(v, (1 - Math.cos(a)) / 2);
      const [no, ni] = [surface.normal(v, 0), surface.normal(v, 1)];
      const w = (1 + Math.cos(a)) / 2;
      const normal = unit([no[0] * w + ni[0] * (1 - w), no[1] * w + ni[1] * (1 - w) + Math.sin(a) * 1.4, no[2] * w + ni[2] * (1 - w)]);
      out.add([pos[0], pos[1] + Math.sin(a) * 0.026, pos[2]], normal);
    }
  }
  for (let i = 0; i < steps; i++) {
    const o = base + i * 2;
    out.tri(o, o + 2, o + 1).tri(o + 1, o + 2, o + 3);
  }
}

/** The crack network as raised tubes, each point knowing how far molten gold must run to reach it. */
function buildSeam(cells: V2[][], surface: Surface, onRim: (p: V2) => boolean, hit: V2, rand: () => number): Seam {
  const seen = new Map<string, [V2, V2]>();
  for (const cell of cells)
    cell.forEach((p, i) => {
      const q = cell[(i + 1) % cell.length];
      if (onRim(p) && onRim(q)) return;
      const k = [key(p), key(q)].sort().join("|");
      if (!seen.has(k)) seen.set(k, [p, q]);
    });
  const links = new Map<string, { to: string; len: number }[]>();
  const where = new Map<string, V2>();
  for (const [p, q] of seen.values()) {
    const len = Math.hypot(p[0] - q[0], p[1] - q[1]);
    for (const [a, b] of [[p, q], [q, p]]) {
      where.set(key(a), a);
      links.set(key(a), [...(links.get(key(a)) ?? []), { to: key(b), len }]);
    }
  }
  const start = [...where].sort((a, b) => dist(a[1], hit) - dist(b[1], hit))[0][0];
  const best = new Map([[start, 0]]);
  const open = new Set([start]);
  while (open.size) {
    const at = [...open].reduce((a, b) => (best.get(a)! <= best.get(b)! ? a : b));
    open.delete(at);
    for (const { to, len } of links.get(at) ?? []) {
      const d = best.get(at)! + len;
      if (d < (best.get(to) ?? Infinity)) { best.set(to, d); open.add(to); }
    }
  }
  const far = Math.max(...best.values()) || 1;

  const b = new Builder();
  const offset: number[] = [], along: number[] = [];
  const RING = 7;
  for (const [p, q] of seen.values()) {
    const len = dist(p, q);
    const steps = Math.max(2, Math.ceil(len / 0.022));
    const phase = rand() * 9;
    for (const depth of [0, 1]) {
      const base = b.count;
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const c: V2 = [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
        const e = 0.004 / (len || 1);
        const c0: V2 = [c[0] - (q[0] - p[0]) * e, c[1] - (q[1] - p[1]) * e];
        const c1: V2 = [c[0] + (q[0] - p[0]) * e, c[1] + (q[1] - p[1]) * e];
        const pos = surface.at(c, depth);
        const nrm = surface.normal(c, depth);
        const side = unit(cross(unit(sub(surface.at(c1, depth), surface.at(c0, depth))), nrm));
        // Seams swell where they meet, the way lacquer pools at a joint.
        const joint = Math.exp(-Math.min(t, 1 - t) * len * 26);
        const w = 0.0125 + 0.0045 * Math.sin(t * len * 31 + phase) + 0.012 * joint;
        const d = Math.min((best.get(key(p)) ?? far) + len * t, (best.get(key(q)) ?? far) + len * (1 - t)) / far;
        for (let r = 0; r < RING; r++) {
          const a = (r / (RING - 1)) * Math.PI;
          const [x, y] = [Math.cos(a), Math.sin(a)];
          const dir: V3 = [side[0] * x + nrm[0] * y, side[1] * x + nrm[1] * y, side[2] * x + nrm[2] * y];
          b.add(pos, dir);
          offset.push(...([0, 1, 2] as const).map((n) => (side[n] * x + nrm[n] * y * 0.62) * w));
          along.push(d);
        }
      }
      for (let i = 0; i < steps; i++)
        for (let r = 0; r < RING - 1; r++) {
          const o = base + i * RING + r;
          b.tri(o, o + 1, o + RING).tri(o + 1, o + RING + 1, o + RING);
        }
    }
  }
  return { ...b.done(), offset: new Float32Array(offset), dist: new Float32Array(along) };
}

const dist = (a: V2, b: V2) => Math.hypot(a[0] - b[0], a[1] - b[1]);

class Builder {
  private p: number[] = [];
  private n: number[] = [];
  private i: number[] = [];
  get count() { return this.p.length / 3; }
  add(p: V3, n: V3) { this.p.push(...p); this.n.push(...n); return this; }
  tri(a: number, b: number, c: number) { this.i.push(a, b, c); return this; }
  done(): Mesh {
    return { position: new Float32Array(this.p), normal: new Float32Array(this.n), index: new Uint32Array(this.i) };
  }
}
