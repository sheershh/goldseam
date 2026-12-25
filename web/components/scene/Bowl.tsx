"use client";
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { buildBowl } from "@/lib/fracture";
import { crack, shimmer } from "@/lib/sound";
import { getAct, getPose, setAct, useEtch, useSeed } from "@/lib/stage";
import { etchAtlas, glazeMaterial, glazeUniforms, goldMaterial } from "./materials";
import { calm, damp, drop, geometry, placeShard, type Shared } from "./shared";

export const GAP = 2.45;

export default function Bowl({ shared }: { shared: Shared }) {
  const seed = useSeed(), etch = useEtch();
  const { gl } = useThree();
  const parts = useMemo(() => {
    const bowl = buildBowl(seed, 26, 0.055);
    const order = bowl.shards.map((_, i) => i).sort((a, b) => bowl.shards[b].area - bowl.shards[a].area);
    const clay = new THREE.MeshStandardMaterial({ color: 0x8d7f70, roughness: 0.95, side: THREE.DoubleSide });
    const impact = new THREE.Vector3(...bowl.impact);
    const shards = order.map((i, rank) => {
      const s = bowl.shards[i];
      const center = new THREE.Vector3(...s.center), out = new THREE.Vector3(...s.out);
      const u = glazeUniforms(shared);
      // Lettering runs level round the bowl, and follows the wall upwards.
      const side = new THREE.Vector3(out.z, 0, -out.x);
      if (side.lengthSq() < 0.01) side.set(1, 0, 0);
      side.normalize();
      u.uMid.value.copy(center); u.uOut.value.copy(out); u.uSide.value.copy(side); u.uUp.value.crossVectors(out, side).normalize();
      u.uCell.value.set(rank % 6, Math.floor(rank / 6));
      return {
        glaze: geometry(s.glaze), clay: geometry(s.clay), material: glazeMaterial(u), u, center, out,
        half: THREE.MathUtils.clamp(Math.sqrt(s.area) * 0.69, 0.17, 0.4), near: center.distanceTo(impact), apart: 0, speed: 0, shy: 0,
      };
    });
    const seam = geometry(bowl.seam);
    seam.setAttribute("aOffset", new THREE.BufferAttribute(bowl.seam.offset, 3));
    seam.setAttribute("aDist", new THREE.BufferAttribute(bowl.seam.dist, 1));
    const gold = { uFlow: { value: 0 }, uDusk: shared.dusk, uCool: { value: 0 } };
    return { shards, clay, seam, gold, goldMat: goldMaterial(gold), impact, raw: bowl.seam };
  }, [seed, shared]);

  useEffect(() => {
    shared.shardAt = parts.shards.map((s) => s.center.clone());
    shared.blow.copy(parts.impact);
    shared.seam = { at: parts.raw.position, dist: parts.raw.dist };
    shared.flow = 0;
    return () => {
      parts.shards.forEach((s) => { s.glaze.dispose(); s.clay.dispose(); s.material.dispose(); });
      parts.seam.dispose(); parts.goldMat.dispose(); parts.clay.dispose();
    };
  }, [parts, shared]);

  useEffect(() => {
    if (!etch.length) { parts.shards.forEach((s) => { s.u.uHalf.value = 0; }); return; }
    let map: THREE.Texture | undefined, gone = false;
    // The lettering uses the page's own typeface, so wait until it has loaded.
    void document.fonts.ready.then(() => {
      if (gone) return;
      map = etchAtlas(etch, gl.capabilities.maxTextureSize >= 4096 && window.innerWidth >= 820 ? 512 : 320);
      parts.shards.forEach((s, i) => { s.u.uAtlas.value = map!; s.u.uHalf.value = i < etch.length ? s.half : 0; });
    });
    return () => { gone = true; map?.dispose(); };
  }, [etch, parts, gl]);

  const refs = useRef<(THREE.Group | null)[]>([]);
  const seamRef = useRef<THREE.Mesh>(null);
  const opened = useRef(0);
  const born = useRef(-1), placed = useRef(false), strike = useRef<THREE.Vector2 | null>(null);
  useEffect(() => { born.current = -1; }, [parts]);
  useEffect(() => {
    const hit = (e: PointerEvent) => {
      if (e.button || (e.target as Element).closest?.("a, button, input, label, pre, .log, .now, .transport, .after, .limits")) return;
      strike.current = new THREE.Vector2((e.clientX / window.innerWidth) * 2 - 1, 1 - (e.clientY / window.innerHeight) * 2);
    };
    window.addEventListener("pointerdown", hit);
    return () => window.removeEventListener("pointerdown", hit);
  }, []);
  const tmp = useMemo(() => ({
    cast: new THREE.Raycaster(), inv: new THREE.Matrix4(), at: new THREE.Vector3(), look: new THREE.Vector3(), out: new THREE.Vector3(), aim: new THREE.Vector3(), turn: 0, spin: 0, tilt: 0,
  }), []);

  useFrame(({ clock, size, viewport, pointer, camera }, raw) => {
    const dt = Math.min(raw, 0.05), t = clock.elapsedTime, pose = getPose(), g = shared.group;
    const narrow = size.width < 820, snap = !placed.current || pose.still;
    const ease = snap ? 1 : 1 - Math.exp(-2.6 * dt);
    placed.current = true;
    shared.dusk.value = snap ? pose.dusk : damp(shared.dusk.value, pose.dusk, 2.2, dt);
    if (born.current < 0) born.current = t;

    // Turn: idle drift, or bring one shard round to the front.
    const faced = typeof pose.face === "number" ? parts.shards[pose.face] : undefined;
    if (faced || pose.face === "blow") {
      tmp.look.copy(faced ? faced.center : parts.impact); tmp.out.copy(faced ? faced.out : parts.impact);
      const want = -Math.atan2(tmp.look.x, tmp.look.z) + (faced ? 0.12 : 0.3);
      const gap = THREE.MathUtils.euclideanModulo(want - tmp.spin + Math.PI, Math.PI * 2) - Math.PI;
      tmp.spin += gap * ease;
    } else if (pose.still) tmp.spin = 0.5;
    else if (!calm) tmp.spin += dt * (pose.flow > 0.5 ? 0.22 : 0.09);
    const lean = faced ? THREE.MathUtils.clamp(Math.atan2(faced.out.y, Math.hypot(faced.out.x, faced.out.z)), -1, 0.4) * pose.focus + pose.lean * (1 - pose.focus) : pose.lean;
    tmp.tilt = THREE.MathUtils.lerp(tmp.tilt, lean, ease);
    g.rotation.set(tmp.tilt, tmp.spin, 0);

    // Place: beside the words, or with the chosen shard at the point the words are about.
    shared.focus = THREE.MathUtils.lerp(shared.focus, faced ? pose.focus : 0, ease);
    const fit = pose.still ? 1 : narrow ? 0.6 : THREE.MathUtils.clamp((viewport.width / 5.6) ** 1.5, 0.6, 1.12);
    g.scale.setScalar(THREE.MathUtils.lerp(g.scale.x, pose.size * fit * (1 - 0.2 * pose.spread * (1 - pose.focus)), ease));
    const px = viewport.width * (narrow ? 0 : pose.x), py = viewport.height * (pose.y + (narrow && !pose.still ? (pose.gallery >= 0 ? 0.05 : 0.2) : 0));
    tmp.aim.set(px, py, 0);
    if (faced) {
      tmp.at.copy(shared.shardAt[pose.face as number] ?? faced.center).multiplyScalar(g.scale.x).applyEuler(g.rotation);
      tmp.aim.lerp(tmp.at.negate().add(tmp.look.set(px, py, 1.2)), pose.focus);
    }
    if (pose.gallery >= 0) { const d = -pose.gallery; tmp.aim.x += d * GAP; tmp.aim.z -= Math.min(Math.abs(d), 4) * 0.7; }
    g.position.lerp(tmp.aim, ease);
    g.visible = pose.gallery < 4;
    g.updateMatrixWorld();

    // The bowl is whole for a moment, then breaks, starting where it was struck.
    const age = pose.still || calm ? 99 : t - born.current;
    tmp.cast.setFromCamera(strike.current ?? pointer, camera);
    tmp.cast.ray.applyMatrix4(tmp.inv.copy(g.matrixWorld).invert());
    const blow = strike.current && !calm && pose.gallery <= 0.5 && tmp.cast.ray.distanceSqToPoint(tmp.at.set(0, 0, 0)) < 1.9;
    let worst = 0, burst = 0;
    parts.shards.forEach((s, i) => {
      const node = refs.current[i];
      if (!node) return;
      const goal = age < 0.3 + s.near * 0.16 ? 0 : pose.spread, opening = goal > s.apart;
      const stiff = opening ? 34 : 9 + s.near * 5;
      const off = tmp.cast.ray.distanceSqToPoint(tmp.at.copy(s.center).addScaledVector(s.out, s.apart * 0.5));
      if (blow) s.speed += 9 * Math.exp(-off * 1.6) + 1.2;
      s.speed += ((goal - s.apart) * stiff - s.speed * 2 * Math.sqrt(stiff) * (opening ? 0.5 : 1)) * dt;
      s.apart = pose.still ? pose.spread : Math.max(0, s.apart + s.speed * dt);
      if (goal === 0 && s.apart < 0.004 && Math.abs(s.speed) < 0.2) s.apart = 0;
      burst = Math.max(burst, s.speed);
      s.shy = damp(s.shy, calm || narrow || pose.focus > 0.3 ? 0 : Math.exp(-off * 7) * 0.3 * Math.min(s.apart * 1.4, 1), 6, dt);
      worst = Math.max(worst, s.apart);
      const on = pose.target === i, bug = pose.bug === i, front = pose.face === i ? 1 - shared.focus : 1;
      const float = calm ? 0 : s.apart * 0.045 * Math.sin(t * 0.8 + i * 1.7) * front;
      placeShard(node, s.center, s.out, i, s.apart, float + s.shy + (on ? 0.12 * s.apart : 0), front);
      const lit = pose.flow > 0 ? 0 : on ? 1 : bug ? 0.9 : pose.read.includes(i) ? 0.35 : 0;
      s.u.uGlow.value = damp(s.u.uGlow.value, lit, 5, dt);
      s.u.uBug.value = damp(s.u.uBug.value, bug && !pose.flow ? 1 : 0, 4, dt);
      s.u.uHeat.value = shared.heat;
      shared.shardAt[i]?.copy(node.position);
    });
    if (blow) { if (pose.lean > 0.4 && getAct() !== "broken") setAct("broken"); crack(1); drop(shared, g.position.x, g.position.z, t, 1.6); } else if (burst > 2.2 && opened.current < 0.05 && !pose.still) crack(0.8);
    opened.current = worst;
    strike.current = null;

    // Gold may not run until the pieces have actually met.
    const flow = parts.gold.uFlow, before = flow.value;
    const goal = worst < 0.03 ? pose.flow : Math.min(pose.flow, flow.value);
    flow.value = goal < flow.value ? damp(flow.value, goal, 9, dt) : Math.min(goal, flow.value + dt * 0.25);
    // A struck bowl loses its gold and has to be mended again.
    if (worst > 0.2) flow.value = 0;
    if (pose.still) flow.value = pose.flow;
    if (pose.flow < 0.02 && flow.value < 0.02) flow.value = 0;
    if (before < 0.995 && flow.value >= 0.995 && !pose.still && pose.gallery < 0.2) { shared.flash = 1; shimmer(); drop(shared, g.position.x, g.position.z, t, 2.6); }
    shared.flow = flow.value;
    shared.pouring = !calm && pose.flow > flow.value + 0.004 && worst < 0.03 && flow.value < 0.86;
    // Gold that has stopped goes cold, also when it stopped short because the repair was wrong.
    const running = flow.value > 0.001 && flow.value < pose.flow - 0.001;
    shared.heat = damp(shared.heat, running ? 1 : 0, 2.2, dt);
    parts.gold.uCool.value = damp(parts.gold.uCool.value, running ? 0 : 1, running ? 6 : 0.7, dt);
    if (seamRef.current) seamRef.current.visible = flow.value > 0.001 && worst < 0.2;
  });

  return (
    <group>
      {parts.shards.map((s, i) => (
        <group key={`${seed}-${i}`} ref={(n) => { refs.current[i] = n; }}>
          <group position={[-s.center.x, -s.center.y, -s.center.z]}>
            <mesh geometry={s.glaze} material={s.material} />
            <mesh geometry={s.clay} material={parts.clay} />
          </group>
        </group>
      ))}
      <mesh ref={seamRef} geometry={parts.seam} material={parts.goldMat} frustumCulled={false} />
    </group>
  );
}
