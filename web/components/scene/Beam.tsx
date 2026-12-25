"use client";
import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { getPose } from "@/lib/stage";
import { damp, type Shared } from "./shared";

/** The museum light: a faint shaft from above, always on the bowl being looked at. */
export default function Beam({ shared }: { shared: Shared }) {
  const ref = useRef<THREE.Mesh>(null);
  const mat = useMemo(() => new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { k: { value: 0 } },
    vertexShader: "varying vec3 vN, vV; varying float vY; void main() { vY = uv.y; vec4 m = modelViewMatrix * vec4(position, 1.0); vN = normalMatrix * normal; vV = m.xyz; gl_Position = projectionMatrix * m; }",
    fragmentShader: `varying vec3 vN, vV; varying float vY; uniform float k;
      void main() { float edge = pow(abs(dot(normalize(vN), normalize(vV))), 2.2);
        gl_FragColor = vec4(vec3(1.0, 0.84, 0.62) * edge * smoothstep(0.0, 0.5, vY) * smoothstep(1.0, 0.75, vY) * k, 0.0); }`,
  }), []);
  useEffect(() => () => mat.dispose(), [mat]);
  useFrame((_, raw) => {
    const dt = Math.min(raw, 0.05), pose = getPose(), m = ref.current;
    if (!m) return;
    m.position.x = damp(m.position.x, pose.gallery >= 0 ? 0 : shared.group.position.x, 4, dt);
    mat.uniforms.k.value = damp(mat.uniforms.k.value, pose.still ? 0 : 0.075 * (1 - shared.focus), 2, dt);
    m.visible = mat.uniforms.k.value > 0.002;
  });
  return <mesh ref={ref} material={mat} position={[0, 1.15, -0.4]}><cylinderGeometry args={[0.35, 1.7, 4.4, 64, 1, true]} /></mesh>;
}
