"use client";
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import * as THREE from "three";
import { calm, drop, type Shared } from "./shared";

const COUNT = 260;

/** Sparks thrown off the front of the running gold, and a burst when the last crack closes. */
export default function Sparks({ shared }: { shared: Shared }) {
  const { gl } = useThree();
  const s = useMemo(() => {
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(COUNT * 3).fill(-99), life = new Float32Array(COUNT);
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("aLife", new THREE.BufferAttribute(life, 1));
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uPx: { value: 1 }, uDusk: shared.dusk },
      vertexShader: `attribute float aLife; varying float vL; uniform float uPx;
        void main() { vL = aLife; vec4 m = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * m; gl_PointSize = (0.4 + aLife) * uPx * 17.0 / -m.z; }`,
      fragmentShader: `varying float vL; uniform float uDusk;
        void main() { float d = length(gl_PointCoord - 0.5); float a = smoothstep(0.5, 0.0, d) * smoothstep(0.0, 0.25, vL);
          gl_FragColor = vec4(mix(vec3(1.0, 0.22, 0.03), vec3(1.0, 0.72, 0.32), vL) * mix(1.2, 5.0, uDusk) * a, a * 0.4); }`,
    });
    return { geo, mat, pos, life, vel: new Float32Array(COUNT * 3), next: 0, owed: 0, at: new THREE.Vector3(), mid: new THREE.Vector3() };
  }, [shared]);
  useEffect(() => () => { s.geo.dispose(); s.mat.dispose(); }, [s]);

  useFrame(({ clock }, raw) => {
    const dt = Math.min(raw, 0.05), { at, dist } = shared.seam, front = shared.flow * 1.12;
    s.mat.uniforms.uPx.value = gl.getPixelRatio();
    const spawn = (near: number, push: number) => {
      // A few random tries are enough to land on a seam point close to the front.
      let pick = -1;
      for (let k = 0; k < 24; k++) { const j = Math.floor(Math.random() * dist.length); if (Math.abs(dist[j] - front) < near) { pick = j; break; } }
      if (pick < 0) return;
      const i = s.next; s.next = (s.next + 1) % COUNT;
      shared.group.localToWorld(s.at.set(at[pick * 3], at[pick * 3 + 1], at[pick * 3 + 2]));
      s.mid.copy(s.at).sub(shared.group.position).normalize();
      s.pos.set([s.at.x, s.at.y, s.at.z], i * 3);
      for (let a = 0; a < 3; a++) s.vel[i * 3 + a] = s.mid.getComponent(a) * push * (0.4 + Math.random()) + (Math.random() - 0.5) * push * 0.9 + (a === 1 ? push * 0.7 : 0);
      s.life[i] = 0.6 + Math.random() * 0.4;
    };
    if (!calm && dist.length) {
      if (shared.heat > 0.3 && shared.flow > 0.01 && shared.flow < 0.99) { s.owed += dt * 80; while (s.owed > 1) { s.owed--; spawn(0.05, 0.9); } }
      if (shared.flash === 1) for (let k = 0; k < 150; k++) spawn(9, 1.9);
    }
    shared.flash = shared.flash < 0.01 ? 0 : shared.flash * Math.exp(-2.4 * dt);
    for (let i = 0; i < COUNT; i++) {
      if (s.life[i] <= 0) continue;
      const k = i * 3;
      s.life[i] = Math.max(0, s.life[i] - dt * 0.75);
      s.vel[k + 1] -= 3.2 * dt;
      for (let a = 0; a < 3; a++) s.pos[k + a] += s.vel[k + a] * dt;
      if (s.pos[k + 1] < shared.floor) {
        if (Math.random() < 0.12) drop(shared, s.pos[k], s.pos[k + 2], clock.elapsedTime, 0.3);
        s.life[i] = 0;
      }
      if (s.life[i] === 0) s.pos[k + 1] = -99;
    }
    s.geo.attributes.position.needsUpdate = s.geo.attributes.aLife.needsUpdate = true;
  });
  return <points geometry={s.geo} material={s.mat} frustumCulled={false} />;
}
