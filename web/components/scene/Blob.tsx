"use client";
import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { plink } from "@/lib/sound";
import { getPose } from "@/lib/stage";
import { BALLS, blobFragment, blobVertex } from "./shaders";
import { damp, drop, type Shared } from "./shared";

/** The agent. It moves to whichever shard is being read, sheds a drop on every action, and ends up in the cracks. */
export default function Blob({ shared }: { shared: Shared }) {
  const ref = useRef<THREE.Mesh>(null);
  const state = useMemo(() => ({
    pos: Array.from({ length: BALLS }, () => new THREE.Vector3(0, 0.6, 0)),
    goal: new THREE.Vector3(), mid: new THREE.Vector3(), pulse: 0, fall: -1, vel: 0, size: 1, loose: 1.7, met: false,
    uniforms: {
      uBalls: { value: Array.from({ length: BALLS }, () => new THREE.Vector4()) },
      uTime: { value: 0 }, uMolten: { value: 0 }, uDusk: shared.dusk, uBound: { value: new THREE.Vector4() }, uViewProj: { value: new THREE.Matrix4() },
    },
  }), [shared]);
  const material = useMemo(() => new THREE.ShaderMaterial({
    vertexShader: blobVertex, fragmentShader: blobFragment, uniforms: state.uniforms, side: THREE.BackSide,
  }), [state]);
  useEffect(() => () => material.dispose(), [material]);

  useFrame(({ clock, pointer }, raw) => {
    const dt = Math.min(raw, 0.05), t = clock.elapsedTime, pose = getPose(), s = state, g = shared.group;
    const at = pose.flow > 0 ? shared.blow : pose.target !== null ? shared.shardAt[pose.target] : undefined;
    if (at) s.goal.copy(at).multiplyScalar(pose.flow > 0 ? 1.04 : 1.12);
    else s.goal.set(0, 0.72 + Math.sin(t * 0.7) * 0.12, 0);
    g.localToWorld(s.goal);
    if (at && pose.flow === 0) {
      // It hangs over the edge of the shard, so it never covers the code.
      s.goal.x += (0.12 + shared.focus * 0.12) * g.scale.x;
      s.goal.y += (0.26 + shared.focus * 0.18) * g.scale.x;
    }
    // With nothing to read it wanders above the bowl and leans towards the pointer.
    if (!at) { s.goal.x += Math.sin(t * 0.5) * 0.3 + pointer.x * 0.35; s.goal.z += 0.35 + Math.cos(t * 0.4) * 0.25; s.goal.y += pointer.y * 0.2; }
    s.loose = damp(s.loose, at ? 1.8 : 2.3, 2, dt);
    s.size = damp(s.size, pose.blob ? 1 - THREE.MathUtils.smoothstep(shared.flow, 0.02, 0.6) : 0, 4, dt);
    const room = g.scale.x / (1 + shared.focus * 1.9), scale = room * s.size;

    if (!s.met) { s.met = true; s.pos.forEach((p) => p.copy(s.goal)); }
    s.pos[0].lerp(s.goal, 1 - Math.exp(-3.4 * dt));
    for (let i = 1; i < BALLS - 1; i++) {
      // Each ball chases the one ahead, which is what stretches the liquid when it moves.
      s.mid.copy(s.pos[i - 1]);
      s.mid.x += Math.sin(t * 1.3 + i * 2.4) * 0.17 * s.loose * room;
      s.mid.y += Math.cos(t * 1.1 + i * 1.9) * 0.13 * s.loose * room;
      s.mid.z += Math.sin(t * 0.9 + i * 3.1) * 0.13 * s.loose * room;
      s.pos[i].lerp(s.mid, 1 - Math.exp(-(7 - i * 0.75) * dt));
      // However fast it moves, it stretches rather than scatters.
      const gap = s.pos[i].distanceTo(s.pos[i - 1]), most = 0.34 * room;
      if (gap > most) s.pos[i].lerp(s.pos[i - 1], 1 - most / gap);
    }
    const d = s.pos[BALLS - 1];
    if (pose.pulse !== s.pulse) { s.pulse = pose.pulse; if (s.fall < 0 && s.size > 0.2) { s.fall = 0; s.vel = 0; d.copy(s.pos[2]); } }
    if (s.fall >= 0) {
      s.vel += dt * 3.4; d.y -= s.vel * dt; s.fall += dt;
      if (d.y < shared.floor + 0.02) { drop(shared, d.x, d.z, t, 1); plink(); s.fall = -1; }
    } else d.copy(s.pos[2]);

    const radii = [0.17, 0.15, 0.13, 0.11, 0.09, 0.07, s.fall >= 0 ? 0.062 : 0];
    const balls = s.uniforms.uBalls.value;
    s.mid.set(0, 0, 0);
    s.pos.forEach((p, i) => { balls[i].set(p.x, p.y, p.z, radii[i] * scale); s.mid.addScaledVector(p, 1 / BALLS); });
    const reach = Math.max(...s.pos.map((p, i) => p.distanceTo(s.mid) + radii[i] * scale)) + 0.12;
    s.uniforms.uBound.value.set(s.mid.x, s.mid.y, s.mid.z, reach);
    s.uniforms.uTime.value = t;
    s.uniforms.uMolten.value = shared.dusk.value * (pose.flow > 0 ? 3.2 : 0.85);
    if (ref.current) { ref.current.position.copy(s.mid); ref.current.scale.setScalar(reach * 2.05); ref.current.visible = scale > 0.03 && !pose.still; }
  });
  return (
    <mesh ref={ref} material={material} frustumCulled={false}
      onBeforeRender={(_, __, camera) => { state.uniforms.uViewProj.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); }}>
      <boxGeometry />
    </mesh>
  );
}
