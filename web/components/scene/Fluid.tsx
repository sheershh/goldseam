"use client";
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js";
import { plink } from "@/lib/sound";
import { getPose } from "@/lib/stage";
import { wordPoints } from "@/lib/word";
import { simShader, splatFragment, splatVertex } from "./fluidShaders";
import { calm, damp, drop, FLOOR, type Shared } from "./shared";

const quadVertex = "out vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }";
const SKIP = "a, button, input, label, pre, .log, .now, .transport, .after, .limits";

/** The agent, as liquid gold. It spells the name, orbits the bowl, hangs over the shard being read, and ends in the cracks. */
export default function Fluid({ shared }: { shared: Shared }) {
  const { gl, size } = useThree();
  const f = useMemo(() => {
    const small = Math.min(window.innerWidth, window.innerHeight) < 700, W = 256, H = small ? 112 : 256, N = W * H;
    const tex = (d: Float32Array) => { const t = new THREE.DataTexture(d as Float32Array<ArrayBuffer>, W, H, THREE.RGBAFormat, THREE.FloatType); t.needsUpdate = true; return t; };
    const pos = new Float32Array(N * 4), vel = new Float32Array(N * 4), ref = new Float32Array(N * 2);
    for (let i = 0; i < N; i++) {
      // It arrives as a pour from above the screen.
      const a = Math.random() * 6.283, r = Math.sqrt(Math.random()) * (0.07 + 0.045 * Math.sin(i)), y = 1.5 + Math.random() * 5;
      pos.set([Math.cos(a) * r + Math.sin(y * 1.3) * 0.1, y, Math.sin(a) * r, Math.random()], i * 4);
      vel.set([0, -3.6, 0, 0.2], i * 4);
      ref.set([((i % W) + 0.5) / W, (Math.floor(i / W) + 0.5) / H], i * 2);
    }
    const target = () => new THREE.WebGLRenderTarget(W, H, { count: 2, type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false });
    const u = {
      tPos: { value: tex(pos) as THREE.Texture }, tVel: { value: tex(vel) as THREE.Texture }, tWord: { value: tex(new Float32Array(N * 4)) }, tSeam: { value: tex(new Float32Array(N * 4).fill(9)) },
      uDt: { value: 0 }, uT: { value: 0 }, uWord: { value: 1 }, uRiver: { value: 0 }, uFlow: { value: 0 }, uHold: { value: 0 }, uFloor: { value: FLOOR }, uAgentR: { value: 0.2 }, uBowlScale: { value: 1 },
      uMouseOn: { value: 0 }, uCalm: { value: calm ? 0 : 1 }, uGroup: { value: shared.group.matrixWorld }, uAgent: { value: new THREE.Vector3() }, uBowl: { value: new THREE.Vector3() },
      uMouse: { value: new THREE.Vector3() }, uMouseV: { value: new THREE.Vector3() }, uWordAt: { value: new THREE.Vector3(0, 0, 1) }, uBurst: { value: new THREE.Vector4() },
    };
    const sim = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: quadVertex, fragmentShader: simShader, uniforms: u, depthTest: false, depthWrite: false, blending: THREE.NoBlending });
    const draw = { tPos: { value: null as THREE.Texture | null }, tVel: { value: null as THREE.Texture | null }, uSize: { value: 0.045 }, uResY: { value: 1 }, uSettled: { value: 0 }, uWord: u.uWord, uRiver: u.uRiver };
    const splat = new THREE.ShaderMaterial({ vertexShader: splatVertex, fragmentShader: splatFragment, uniforms: draw, depthTest: false, depthWrite: false, transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(N * 3), 3));
    geo.setAttribute("ref", new THREE.BufferAttribute(ref, 2));
    const points = new THREE.Points(geo, splat); points.frustumCulled = false;
    const scene = new THREE.Scene(); scene.add(points);
    // Thousands of droplets can overlap in one pixel, which half precision turns into grain.
    const fine = gl.extensions.has("EXT_float_blend") && gl.extensions.has("OES_texture_float_linear");
    const soft = () => new THREE.WebGLRenderTarget(1, 1, { type: fine ? THREE.FloatType : THREE.HalfFloatType, depthBuffer: false });
    const blur = new THREE.ShaderMaterial({
      vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }", uniforms: { t: { value: null as THREE.Texture | null }, d: { value: new THREE.Vector2() } }, depthTest: false, depthWrite: false, blending: THREE.NoBlending,
      fragmentShader: `varying vec2 vUv; uniform sampler2D t; uniform vec2 d;
        void main() { gl_FragColor = texture2D(t, vUv) * 0.227 + (texture2D(t, vUv + d * 1.385) + texture2D(t, vUv - d * 1.385)) * 0.316 + (texture2D(t, vUv + d * 3.231) + texture2D(t, vUv - d * 3.231)) * 0.0703; }`,
    });
    return { W, H, N, sims: [target(), target()], flip: 0, u, sim, draw, splat, geo, scene, field: soft(), back: soft(), blur, quad: new FullScreenQuad(), tex, small };
  }, [shared, gl]);
  useEffect(() => () => {
    f.sims.forEach((s) => s.dispose()); f.field.dispose(); f.back.dispose(); f.sim.dispose(); f.splat.dispose(); f.blur.dispose(); f.geo.dispose(); f.quad.dispose(); shared.fluid = null;
  }, [f, shared]);

  const tall = size.width < size.height;
  useEffect(() => {
    let gone = false;
    const face = getComputedStyle(document.documentElement).getPropertyValue("--display");
    void document.fonts.load(`400 80px ${face}`).catch(() => null).then(() => document.fonts.ready).then(() => {
      if (!gone) f.u.tWord.value = f.tex(wordPoints(tall ? ["GOLD", "SEAM"] : ["GOLDSEAM"], `${face}, sans-serif`, f.N));
    });
    return () => { gone = true; };
  }, [f, tall]);

  const s = useRef({ seam: null as Float32Array | null, burst: 0, at: new THREE.Vector2(), hold: 0, age: 0, pulse: 0, mouse: new THREE.Vector3(), moved: false, ray: new THREE.Raycaster(), plane: new THREE.Plane(new THREE.Vector3(0, 0, 1), -0.15), hit: new THREE.Vector3(), agent: new THREE.Vector3() });
  useEffect(() => {
    const down = (e: PointerEvent) => {
      if (calm || e.button || (e.target as Element).closest?.(SKIP)) return;
      s.current.at.set((e.clientX / window.innerWidth) * 2 - 1, 1 - (e.clientY / window.innerHeight) * 2); s.current.burst = 1;
    };
    const move = () => { s.current.moved = true; };
    window.addEventListener("pointerdown", down); window.addEventListener("pointermove", move);
    return () => { window.removeEventListener("pointerdown", down); window.removeEventListener("pointermove", move); };
  }, []);

  useFrame(({ clock, camera, pointer, viewport }, raw) => {
    const pose = getPose(), c = s.current, u = f.u, g = shared.group, t = clock.elapsedTime, dt = Math.min(raw, 1 / 30);
    if (pose.still) { shared.fluid = null; return; }
    if (shared.seam.at !== c.seam && shared.seam.dist.length) {
      // Hand every droplet its own place in the cracks.
      c.seam = shared.seam.at;
      const d = new Float32Array(f.N * 4), n = shared.seam.dist.length;
      for (let i = 0; i < f.N; i++) { const j = Math.floor(Math.random() * n); d.set([c.seam[j * 3], c.seam[j * 3 + 1], c.seam[j * 3 + 2], shared.seam.dist[j]], i * 4); }
      u.tSeam.value.dispose(); u.tSeam.value = f.tex(d);
    }
    c.age += dt;
    const word = pose.word > 0.5;
    u.uT.value = t; u.uWord.value = word ? 1 : 0; u.uRiver.value = pose.gallery >= 0 ? 1 : 0; u.uFlow.value = shared.flow; u.uFloor.value = shared.floor;
    u.uWordAt.value.set(0, viewport.height * (tall ? 0.2 : 0.13), viewport.width * (tall ? 0.9 : 0.88));

    // The agent hangs over the edge of the shard it is reading, so it never covers the code.
    const at = pose.flow > 0 ? shared.blow : pose.target !== null ? shared.shardAt[pose.target] : undefined;
    if (at) c.agent.copy(at).multiplyScalar(pose.flow > 0 ? 1.04 : 1.12); else c.agent.set(0, 0.5 + Math.sin(t * 0.7) * 0.12, 0);
    g.localToWorld(c.agent);
    if (at && pose.flow === 0) { c.agent.x += (0.12 + shared.focus * 0.12) * g.scale.x; c.agent.y += (0.26 + shared.focus * 0.16) * g.scale.x; }
    u.uAgent.value.lerp(c.agent, 1 - Math.exp(-4 * dt));
    u.uAgentR.value = (0.2 * g.scale.x) / (1 + shared.focus * 1.7);
    u.uBowl.value.copy(g.position); u.uBowlScale.value = g.scale.x;
    if (pose.pulse !== c.pulse) { c.pulse = pose.pulse; if (!word) { drop(shared, c.agent.x, c.agent.z, t, 1); plink(); } }

    c.ray.setFromCamera(pointer, camera);
    if (c.ray.ray.intersectPlane(c.plane, c.hit)) {
      const first = u.uMouseOn.value === 0;
      if (c.moved && !calm) u.uMouseOn.value = 1;
      if (first) c.mouse.copy(c.hit);
      u.uMouseV.value.copy(c.hit).sub(c.mouse).divideScalar(Math.max(raw, 0.004)).clampLength(0, 5);
      c.mouse.copy(c.hit); u.uMouse.value.copy(c.hit);
    }
    u.uBurst.value.w = 0;
    if (c.burst) {
      c.burst = 0; c.ray.setFromCamera(c.at, camera);
      if (c.ray.ray.intersectPlane(c.plane, c.hit)) u.uBurst.value.set(c.hit.x, c.hit.y, c.hit.z, word ? 6.5 : 3);
      if (!word) c.hold = Math.min(c.hold, 0.25); drop(shared, c.hit.x, c.hit.z, t, 1.8);
    }
    // For a moment after a blow nothing holds the liquid together, then it gathers itself again.
    c.hold = c.age < 0.95 && !calm ? 0 : Math.min(1, c.hold + dt * 0.75);
    u.uHold.value = Math.max(0, c.hold) ** 1.6;
    f.draw.uSettled.value = damp(f.draw.uSettled.value, shared.flow > 0.99 ? 1 : 0, shared.flow > 0.99 ? 1.8 : 6, dt);

    const auto = gl.autoClear, color = gl.getClearColor(new THREE.Color()), alpha = gl.getClearAlpha();
    gl.autoClear = false;
    const steps = calm && c.age < 0.2 ? 60 : raw > 0.022 ? 2 : 1;
    u.uDt.value = steps === 2 ? dt / 2 : dt;
    for (let i = 0; i < steps; i++) {
      const to = f.sims[f.flip];
      f.quad.material = f.sim; gl.setRenderTarget(to); f.quad.render(gl);
      u.tPos.value = to.textures[0]; u.tVel.value = to.textures[1]; f.flip = 1 - f.flip; u.uBurst.value.w = 0;
    }
    const w = Math.round(gl.domElement.width * 0.5), h = Math.round(gl.domElement.height * 0.5);
    if (f.field.width !== w || f.field.height !== h) { f.field.setSize(w, h); f.back.setSize(w, h); }
    f.draw.tPos.value = u.tPos.value; f.draw.tVel.value = u.tVel.value; f.draw.uResY.value = h;
    f.draw.uSize.value = word ? (tall ? 0.028 : 0.036) : 0.027;
    gl.setClearColor(0, 0); gl.setRenderTarget(f.field); gl.clear(); gl.render(f.scene, camera);
    f.quad.material = f.blur;
    for (let i = 0; i < 2; i++) {
      f.blur.uniforms.t.value = f.field.texture; f.blur.uniforms.d.value.set((1 + i) / w, 0); gl.setRenderTarget(f.back); f.quad.render(gl);
      f.blur.uniforms.t.value = f.back.texture; f.blur.uniforms.d.value.set(0, (1 + i) / h); gl.setRenderTarget(f.field); f.quad.render(gl);
    }
    gl.setRenderTarget(null); gl.setClearColor(color, alpha); gl.autoClear = auto;
    shared.fluid = f.field.texture;
  });
  return null;
}
