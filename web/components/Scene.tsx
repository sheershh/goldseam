"use client";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { Reflector } from "three/examples/jsm/objects/Reflector.js";
import { buildBowl, type Mesh } from "@/lib/fracture";
import { getPose, useSeed } from "@/lib/stage";
import { BALLS, blobFragment, blobVertex, DROPS, NOISE, poolShader } from "./shaders";

const FLOOR = -1.02;
const damp = THREE.MathUtils.damp;
const calm = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
/** Shared between parts of the scene: where the bowl is, and the rings on the pool. */
type Shared = { group: THREE.Group; shardAt: THREE.Vector3[]; drops: THREE.Vector4[]; next: number; flow: number };

function drop(s: Shared, x: number, z: number, t: number, force: number) {
  s.drops[s.next].set(x, z, t, force);
  s.next = (s.next + 1) % DROPS;
}

function geometry(m: Mesh) {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(m.position, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(m.normal, 3));
  g.setIndex(new THREE.BufferAttribute(m.index, 1));
  return g;
}

/** A small lit room, baked once into the reflections used by the glaze and the seams. */
function Studio() {
  const { gl, scene } = useThree();
  useEffect(() => {
    const room = new THREE.Scene();
    room.background = new THREE.Color(0.16, 0.2, 0.18);
    const panel = (color: number, power: number, at: [number, number, number], w: number, h: number) => {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(w, h),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power), side: THREE.DoubleSide }),
      );
      m.position.set(...at);
      m.lookAt(0, 0, 0);
      room.add(m);
    };
    panel(0xfff4e2, 9, [-5, 5.5, 3.5], 5, 4);
    panel(0xffffff, 7, [6.5, 1.8, 1.5], 0.9, 7);
    panel(0xe6fff4, 5, [1, 3, -8], 6, 2.4);
    panel(0x0b0f0d, 1, [0, -6, 0], 14, 14);
    const pm = new THREE.PMREMGenerator(gl);
    const target = pm.fromScene(room, 0.03);
    scene.environment = target.texture;
    return () => { scene.environment = null; target.dispose(); pm.dispose(); };
  }, [gl, scene]);
  return null;
}

function glazeMaterial() {
  const m = new THREE.MeshPhysicalMaterial({ color: 0x131415, roughness: 0.36, clearcoat: 0.55, clearcoatRoughness: 0.22, side: THREE.DoubleSide });
  const glow = { value: 0 };
  m.onBeforeCompile = (s) => {
    s.uniforms.uGlow = glow;
    s.vertexShader = s.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vObj;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvObj = position;");
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", `#include <common>\nvarying vec3 vObj; uniform float uGlow;\n${NOISE}`)
      .replace("#include <color_fragment>", `#include <color_fragment>
        float cloud = fbm(vObj * 2.3 + 4.0), grit = vnoise(vObj * 60.0);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.105, 0.036, 0.018), smoothstep(0.5, 0.74, cloud) * 0.85);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.10, 0.115, 0.108), smoothstep(0.82, 0.95, grit) * 0.6);`)
      .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor += (fbm(vObj * 7.0) - 0.5) * 0.35;")
      .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>
        vec3 q = vObj * 26.0; float n0 = vnoise(q);
        vec3 bump = vec3(vnoise(q + vec3(0.2,0,0)) - n0, vnoise(q + vec3(0,0.2,0)) - n0, vnoise(q + vec3(0,0,0.2)) - n0);
        normal = normalize(normal - normalMatrix2(bump) * 0.5);`)
      .replace("void main() {", "uniform mat3 normalMatrix;\nvec3 normalMatrix2(vec3 v) { return normalMatrix * v; }\nvoid main() {")
      .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3(0.95, 0.52, 0.12) * uGlow * (0.25 + 0.75 * pow(1.0 - abs(dot(normalize(vViewPosition), normal)), 2.0));");
  };
  m.customProgramCacheKey = () => "glaze";
  return { material: m, glow };
}

function Bowl({ shared }: { shared: Shared }) {
  const seed = useSeed();
  const parts = useMemo(() => {
    const bowl = buildBowl(seed, 26, 0.055);
    const order = bowl.shards.map((_, i) => i).sort((a, b) => bowl.shards[b].area - bowl.shards[a].area);
    const clay = new THREE.MeshStandardMaterial({ color: 0x8d7f70, roughness: 0.95, side: THREE.DoubleSide });
    const impact = new THREE.Vector3(...bowl.impact);
    const shards = order.map((i) => {
      const s = bowl.shards[i];
      const center = new THREE.Vector3(...s.center);
      const { material, glow } = glazeMaterial();
      return {
        glaze: geometry(s.glaze), clay: geometry(s.clay),
        material, glow, center, out: new THREE.Vector3(...s.out), near: center.distanceTo(impact),
        spin: new THREE.Vector3(Math.sin(i * 12.9), Math.sin(i * 78.2), Math.sin(i * 37.7)), apart: 0, speed: 0, shy: 0,
      };
    });
    const seam = geometry(bowl.seam);
    seam.setAttribute("aOffset", new THREE.BufferAttribute(bowl.seam.offset, 3));
    seam.setAttribute("aDist", new THREE.BufferAttribute(bowl.seam.dist, 1));
    const flow = { value: 0 };
    const gold = new THREE.MeshStandardMaterial({ color: 0xffb640, metalness: 1, roughness: 0.2, emissive: 0x3a1c00, side: THREE.DoubleSide });
    gold.onBeforeCompile = (s) => {
      s.uniforms.uFlow = flow;
      s.vertexShader = s.vertexShader
        .replace("#include <common>", "#include <common>\nattribute vec3 aOffset; attribute float aDist; uniform float uFlow; varying float vHot;")
        .replace("#include <begin_vertex>", `
          float lead = uFlow * 1.12 - aDist;
          float grow = smoothstep(0.0, 0.05, lead);
          float swell = exp(-pow((lead - 0.045) * 26.0, 2.0)) * step(0.001, uFlow) * step(uFlow, 0.999);
          vHot = swell; vec3 transformed = position + aOffset * grow * (1.0 + 1.3 * swell);`);
      s.fragmentShader = s.fragmentShader
        .replace("#include <common>", "#include <common>\nvarying float vHot;")
        .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3(1.0, 0.38, 0.05) * vHot * 1.6;");
    };
    return { shards, clay, seam, gold, flow };
  }, [seed]);

  useEffect(() => {
    shared.shardAt = parts.shards.map((s) => s.center.clone());
    return () => {
      parts.shards.forEach((s) => { s.glaze.dispose(); s.clay.dispose(); s.material.dispose(); });
      parts.seam.dispose(); parts.gold.dispose(); parts.clay.dispose();
    };
  }, [parts, shared]);

  const refs = useRef<(THREE.Group | null)[]>([]);
  const born = useRef(-1);
  const placed = useRef(false);
  useEffect(() => { born.current = -1; }, [parts]);
  const ray = useMemo(() => ({ cast: new THREE.Raycaster(), inv: new THREE.Matrix4(), at: new THREE.Vector3() }), []);
  const seamRef = useRef<THREE.Mesh>(null);
  useFrame(({ clock, size, viewport, pointer, camera }, raw) => {
    const dt = Math.min(raw, 0.05), t = clock.elapsedTime, pose = getPose(), g = shared.group;
    const narrow = size.width < 820;
    // The first frame is placed, not eased, so the bowl never slides across the headline.
    const ease = placed.current && !pose.still ? 1 - Math.exp(-3 * dt) : 1;
    placed.current = true;
    g.position.x = THREE.MathUtils.lerp(g.position.x, viewport.width * (narrow ? 0 : pose.x), ease);
    g.position.y = THREE.MathUtils.lerp(g.position.y, viewport.height * (narrow ? pose.y + 0.2 : pose.y), ease);
    // A bowl that is apart takes more room, so it is drawn smaller and never covers the words beside it.
    const fit = pose.still ? 1 : narrow ? 0.6 : THREE.MathUtils.clamp((viewport.width / 5.6) ** 1.5, 0.6, 1.12);
    g.scale.setScalar(THREE.MathUtils.lerp(g.scale.x, pose.size * fit * (1 - 0.2 * pose.spread), ease));
    if (pose.still) g.rotation.y = 0.5;
    else if (!calm) g.rotation.y += dt * (pose.flow > 0.5 ? 0.22 : 0.09);
    if (born.current < 0) born.current = t;
    // The bowl is whole for a moment, then breaks, starting where it was struck.
    const age = pose.still || calm ? 99 : t - born.current;
    ray.cast.setFromCamera(pointer, camera);
    ray.cast.ray.applyMatrix4(ray.inv.copy(g.matrixWorld).invert());
    let worst = 0;
    parts.shards.forEach((s, i) => {
      const node = refs.current[i];
      if (!node) return;
      // Shards far from the blow settle first; the small ones round the impact go in last.
      const goal = age < 0.7 + s.near * 0.16 ? 0 : pose.spread, opening = goal > s.apart;
      const stiff = opening ? 34 : 9 + s.near * 5;
      s.speed += ((goal - s.apart) * stiff - s.speed * 2 * Math.sqrt(stiff) * (opening ? 0.5 : 1)) * dt;
      s.apart = pose.still ? pose.spread : Math.max(0, s.apart + s.speed * dt);
      if (goal === 0 && s.apart < 0.004) s.apart = 0;
      const gap = ray.cast.ray.distanceSqToPoint(ray.at.copy(s.center).addScaledVector(s.out, s.apart * 0.5));
      s.shy = damp(s.shy, calm || narrow ? 0 : Math.exp(-gap * 7) * 0.3 * Math.min(s.apart * 1.4, 1), 6, dt);
      worst = Math.max(worst, s.apart);
      const on = pose.target === i, bug = pose.bug === i;
      const float = s.apart * 0.045 * (calm ? 0 : Math.sin(t * 0.8 + i * 1.7));
      node.position.copy(s.center).addScaledVector(s.out, s.apart * (0.5 + 0.28 * Math.sin(i * 5.3)) + float + s.shy + (on ? 0.12 * s.apart : 0));
      node.rotation.set(s.spin.x * s.apart * 0.55, s.spin.y * s.apart * 0.55, s.spin.z * s.apart * 0.55 + float);
      s.glow.value = damp(s.glow.value, on ? 1.1 : bug && pose.flow === 0 ? 0.7 : pose.read.includes(i) && pose.flow === 0 ? 0.16 : 0, 5, dt);
      shared.shardAt[i]?.copy(node.position);
    });
    // Gold may not run until the pieces have actually met.
    const goal = worst < 0.03 ? pose.flow : Math.min(pose.flow, parts.flow.value);
    parts.flow.value = goal < parts.flow.value ? damp(parts.flow.value, goal, 9, dt) : Math.min(goal, parts.flow.value + dt * 0.34);
    if (pose.still) parts.flow.value = pose.flow;
    shared.flow = parts.flow.value;
    if (seamRef.current) seamRef.current.visible = parts.flow.value > 0.001 && worst < 0.2;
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
      <mesh ref={seamRef} geometry={parts.seam} material={parts.gold} frustumCulled={false} />
    </group>
  );
}

/** The agent. It moves to whichever shard is being read, sheds a drop on every action, and ends up in the cracks. */
function Blob({ shared }: { shared: Shared }) {
  const ref = useRef<THREE.Mesh>(null);
  const state = useMemo(() => ({
    pos: Array.from({ length: BALLS }, () => new THREE.Vector3(0, 0.6, 0)),
    goal: new THREE.Vector3(), mid: new THREE.Vector3(), pulse: 0, fall: -1, vel: 0, size: 1, loose: 1.7, met: false,
    uniforms: {
      uBalls: { value: Array.from({ length: BALLS }, () => new THREE.Vector4()) },
      uTime: { value: 0 }, uBound: { value: new THREE.Vector4() }, uViewProj: { value: new THREE.Matrix4() },
    },
  }), []);
  const material = useMemo(() => new THREE.ShaderMaterial({
    vertexShader: blobVertex, fragmentShader: blobFragment, uniforms: state.uniforms, side: THREE.BackSide,
  }), [state]);
  useEffect(() => () => material.dispose(), [material]);

  useFrame(({ clock, pointer }, raw) => {
    const dt = Math.min(raw, 0.05), t = clock.elapsedTime, pose = getPose(), s = state, g = shared.group;
    const at = pose.target !== null ? shared.shardAt[pose.target] : undefined;
    if (at) s.goal.copy(at).multiplyScalar(1.12);
    else s.goal.set(0, 0.72 + Math.sin(t * 0.7) * 0.12, 0);
    g.localToWorld(s.goal);
    // With nothing to read it wanders above the bowl and leans towards the pointer.
    if (!at) { s.goal.x += Math.sin(t * 0.5) * 0.3 + pointer.x * 0.35; s.goal.z += 0.35 + Math.cos(t * 0.4) * 0.25; s.goal.y += pointer.y * 0.2; }
    s.loose = damp(s.loose, at ? 1 : 1.7, 2, dt);
    s.size = damp(s.size, pose.blob ? 1 - THREE.MathUtils.smoothstep(shared.flow, 0.02, 0.7) : 0, 4, dt);
    const scale = g.scale.x * s.size;

    if (!s.met) { s.met = true; s.pos.forEach((p) => p.copy(s.goal)); }
    s.pos[0].lerp(s.goal, 1 - Math.exp(-3.4 * dt));
    for (let i = 1; i < BALLS - 1; i++) {
      // Each ball chases the one ahead, which is what stretches the liquid when it moves.
      s.mid.copy(s.pos[i - 1]);
      s.mid.x += Math.sin(t * 1.3 + i * 2.4) * 0.17 * s.loose * g.scale.x;
      s.mid.y += Math.cos(t * 1.1 + i * 1.9) * 0.13 * s.loose * g.scale.x;
      s.mid.z += Math.sin(t * 0.9 + i * 3.1) * 0.13 * s.loose * g.scale.x;
      s.pos[i].lerp(s.mid, 1 - Math.exp(-(7 - i * 0.75) * dt));
    }
    const d = s.pos[BALLS - 1];
    if (pose.pulse !== s.pulse) { s.pulse = pose.pulse; if (s.fall < 0 && s.size > 0.2) { s.fall = 0; s.vel = 0; d.copy(s.pos[2]); } }
    if (s.fall >= 0) {
      s.vel += dt * 3.4; d.y -= s.vel * dt; s.fall += dt;
      if (d.y < FLOOR + 0.02) { drop(shared, d.x, d.z, t, 1); s.fall = -1; }
    } else d.copy(s.pos[2]);

    const radii = [0.2, 0.17, 0.145, 0.12, 0.1, 0.08, s.fall >= 0 ? 0.062 : 0];
    const balls = s.uniforms.uBalls.value;
    s.mid.set(0, 0, 0);
    s.pos.forEach((p, i) => { balls[i].set(p.x, p.y, p.z, radii[i] * scale); s.mid.addScaledVector(p, 1 / BALLS); });
    const reach = Math.max(...s.pos.map((p, i) => p.distanceTo(s.mid) + radii[i])) + 0.12;
    s.uniforms.uBound.value.set(s.mid.x, s.mid.y, s.mid.z, reach);
    s.uniforms.uTime.value = t;
    if (ref.current) { ref.current.position.copy(s.mid); ref.current.scale.setScalar(reach * 2.05); ref.current.visible = scale > 0.03 && !pose.still; }
  });
  return (
    <mesh ref={ref} material={material} frustumCulled={false}
      onBeforeRender={(_, __, camera) => { state.uniforms.uViewProj.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); }}>
      <boxGeometry />
    </mesh>
  );
}

function Pool({ shared }: { shared: Shared }) {
  const { size } = useThree();
  const mirror = useMemo(() => {
    const px = Math.min(size.width, 1400) * 0.6;
    const m = new Reflector(new THREE.CircleGeometry(4.2, 64), { textureWidth: px, textureHeight: px * (size.height / Math.max(size.width, 1)), shader: poolShader, clipBias: 0.002 });
    const mat = m.material as THREE.ShaderMaterial;
    mat.transparent = true;
    mat.uniforms.uDrops.value = shared.drops;
    mat.uniforms.uTint.value = new THREE.Color("#5d7a6d");
    m.rotation.x = -Math.PI / 2;
    m.position.y = FLOOR;
    return m;
    // The mirror keeps its first resolution; rebuilding it on every resize would flash.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shared]);
  useEffect(() => () => mirror.dispose(), [mirror]);
  const last = useRef(new THREE.Vector2());
  const hit = useMemo(() => ({ ray: new THREE.Raycaster(), plane: new THREE.Plane(new THREE.Vector3(0, 1, 0), -FLOOR), at: new THREE.Vector3() }), []);
  useFrame(({ clock, pointer, camera }) => {
    const t = clock.elapsedTime;
    (mirror.material as THREE.ShaderMaterial).uniforms.uTime.value = t;
    mirror.position.x = shared.group.position.x;
    mirror.visible = !getPose().still;
    if (last.current.distanceTo(pointer) > 0.07) {
      last.current.copy(pointer);
      hit.ray.setFromCamera(pointer, camera);
      if (hit.ray.ray.intersectPlane(hit.plane, hit.at) && hit.at.length() < 5) drop(shared, hit.at.x, hit.at.z, t, 0.4);
    }
  });
  return <primitive object={mirror} />;
}

function World() {
  const shared = useMemo<Shared>(() => ({
    group: new THREE.Group(), shardAt: [], next: 0, flow: 0,
    drops: Array.from({ length: DROPS }, () => new THREE.Vector4(0, 0, -99, 0)),
  }), []);
  const { camera, pointer } = useThree();
  useFrame((_, raw) => {
    const dt = Math.min(raw, 0.05);
    camera.position.x = damp(camera.position.x, pointer.x * 0.35, 2, dt);
    camera.position.y = damp(camera.position.y, 1.25 + pointer.y * 0.2, 2, dt);
    camera.lookAt(0, 0.02, 0);
  });
  return (
    <>
      <Studio />
      <directionalLight position={[-4, 6, 3]} intensity={1.6} color="#fff2dc" />
      <primitive object={shared.group}><Bowl shared={shared} /></primitive>
      <Blob shared={shared} />
      <Pool shared={shared} />
    </>
  );
}

export default function Scene({ paused = false }: { paused?: boolean }) {
  return (
    <Canvas dpr={[1, 1.75]} camera={{ fov: 30, position: [0, 1.25, 6.4] }} gl={{ alpha: true, antialias: true, powerPreference: "high-performance", stencil: false }}
      frameloop={paused ? "never" : "always"}
      onCreated={({ gl }) => { gl.toneMappingExposure = 1.05; }} eventSource={typeof document === "undefined" ? undefined : document.body} eventPrefix="client">
      <World />
    </Canvas>
  );
}
