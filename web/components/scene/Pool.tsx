"use client";
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { Reflector } from "three/examples/jsm/objects/Reflector.js";
import { getPose } from "@/lib/stage";
import { poolShader } from "./shaders";
import { damp, drop, FLOOR, type Shared } from "./shared";

export default function Pool({ shared }: { shared: Shared }) {
  const { size } = useThree();
  const mirror = useMemo(() => {
    const px = Math.min(size.width, 1400) * 0.6;
    const m = new Reflector(new THREE.CircleGeometry(4.2, 64), { textureWidth: px, textureHeight: px * (size.height / Math.max(size.width, 1)), shader: poolShader, clipBias: 0.002 });
    const mat = m.material as THREE.ShaderMaterial;
    mat.transparent = true;
    mat.uniforms.uDrops.value = shared.drops;
    mat.uniforms.uDusk = shared.dusk;
    mat.uniforms.uTint.value = new THREE.Color("#5d7a6d");
    m.rotation.x = -Math.PI / 2;
    return m;
    // The mirror keeps its first resolution; rebuilding it on every resize would flash.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shared]);
  useEffect(() => () => mirror.dispose(), [mirror]);
  const last = useRef(new THREE.Vector2());
  const hit = useMemo(() => ({ ray: new THREE.Raycaster(), plane: new THREE.Plane(new THREE.Vector3(0, 1, 0), -FLOOR), at: new THREE.Vector3() }), []);
  useFrame(({ clock, pointer, camera }, raw) => {
    const t = clock.elapsedTime, pose = getPose(), dt = Math.min(raw, 0.05);
    (mirror.material as THREE.ShaderMaterial).uniforms.uTime.value = t;
    mirror.position.x = damp(mirror.position.x, pose.gallery >= 0 ? 0 : shared.group.position.x, 4, dt);
    // The water drops out of sight when the camera moves in, so it never cuts through a shard.
    mirror.position.y = shared.floor = FLOOR - shared.focus * 3;
    mirror.visible = !pose.still && shared.focus < 0.9;
    if (last.current.distanceTo(pointer) > 0.07) {
      last.current.copy(pointer);
      hit.ray.setFromCamera(pointer, camera);
      if (hit.ray.ray.intersectPlane(hit.plane, hit.at) && hit.at.length() < 5) drop(shared, hit.at.x, hit.at.z, t, 0.4);
    }
  });
  return <primitive object={mirror} />;
}
