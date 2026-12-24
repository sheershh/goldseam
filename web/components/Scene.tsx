"use client";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import Bowl from "./scene/Bowl";
import Fluid from "./scene/Fluid";
import Gallery from "./scene/Gallery";
import Pool from "./scene/Pool";
import Post from "./scene/Post";
import { damp, makeShared, type Shared } from "./scene/shared";
import Sparks from "./scene/Sparks";

/** A small lit room, baked once into the reflections used by the glaze and the seams. It dims at dusk. */
function Studio({ shared }: { shared: Shared }) {
  const { gl, scene } = useThree();
  const sun = useRef<THREE.DirectionalLight>(null), moon = useRef<THREE.DirectionalLight>(null), fire = useRef<THREE.PointLight>(null);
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
    panel(0xdfe8ff, 2.2, [1, 3, -8], 6, 2.4);
    panel(0x0b0f0d, 1, [0, -6, 0], 14, 14);
    const pm = new THREE.PMREMGenerator(gl);
    const target = pm.fromScene(room, 0.03);
    scene.environment = target.texture;
    return () => { scene.environment = null; target.dispose(); pm.dispose(); };
  }, [gl, scene]);
  useFrame(({ clock }) => {
    const n = shared.dusk.value;
    scene.environmentIntensity = THREE.MathUtils.lerp(1, 0.75, n);
    if (sun.current) sun.current.intensity = 1.6 * (1 - n);
    if (moon.current) moon.current.intensity = 0.8 * n;
    if (fire.current) {
      // The gold is its own light while it runs.
      const flicker = 0.85 + 0.15 * Math.sin(clock.elapsedTime * 17) * Math.sin(clock.elapsedTime * 11.3);
      fire.current.intensity = (shared.heat * 5 * flicker + shared.flash * 22) * (0.25 + 0.75 * n);
      fire.current.position.copy(shared.group.position).add(new THREE.Vector3(0, 0.15, 0));
    }
  });
  return (
    <>
      <directionalLight ref={sun} position={[-4, 6, 3]} color="#fff2dc" />
      <directionalLight ref={moon} position={[3, 3.5, -5]} color="#7fa8ff" intensity={0} />
      <pointLight ref={fire} color="#ff8a2a" intensity={0} distance={6} />
    </>
  );
}

function World() {
  const shared = useMemo(makeShared, []);
  const { camera, pointer } = useThree();
  useFrame((_, raw) => {
    const dt = Math.min(raw, 0.05);
    camera.position.x = damp(camera.position.x, pointer.x * 0.35, 2, dt);
    camera.position.y = damp(camera.position.y, 1.25 + pointer.y * 0.2, 2, dt);
    camera.lookAt(0, 0.02, 0);
  });
  return (
    <>
      <Studio shared={shared} />
      <primitive object={shared.group}><Bowl shared={shared} /></primitive>
      <Fluid shared={shared} />
      <Sparks shared={shared} />
      <Gallery shared={shared} />
      <Pool shared={shared} />
      <Post shared={shared} />
    </>
  );
}

export default function Scene({ paused = false }: { paused?: boolean }) {
  return (
    <Canvas dpr={[1, 1.6]} camera={{ fov: 30, position: [0, 1.25, 6.4] }} gl={{ alpha: true, antialias: false, powerPreference: "high-performance", stencil: false }}
      frameloop={paused ? "never" : "always"}
      onCreated={({ gl }) => { gl.toneMappingExposure = 1.05; }} eventSource={typeof document === "undefined" ? undefined : document.body} eventPrefix="client">
      <World />
    </Canvas>
  );
}
