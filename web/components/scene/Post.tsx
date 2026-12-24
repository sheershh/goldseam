"use client";
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js";
import { getPose } from "@/lib/stage";
import { goldShader } from "./fluidShaders";
import type { Shared } from "./shared";

const MIPS = 6;
const vertexShader = "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }";

/** Bloom that leaves transparency alone, so the page's own background shows behind the canvas. */
export default function Post({ shared }: { shared: Shared }) {
  const { setDpr } = useThree();
  const p = useMemo(() => {
    const make = (samples = 0) => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples, depthBuffer: samples > 0 });
    const down = new THREE.ShaderMaterial({
      vertexShader, depthTest: false, depthWrite: false, blending: THREE.NoBlending, uniforms: { t: { value: null }, px: { value: new THREE.Vector2() }, first: { value: 0 } },
      fragmentShader: `varying vec2 vUv; uniform sampler2D t; uniform vec2 px; uniform float first;
        vec3 s(float x, float y) { vec3 c = min(texture2D(t, vUv + vec2(x, y) * px).rgb, vec3(14.0));
          if (first > 0.5) { float l = max(c.r, max(c.g, c.b)); c *= smoothstep(1.0, 2.4, l) / (1.0 + l * 0.2); } return c; }
        void main() {
          vec3 c = s(0.,0.) * 0.125 + (s(-1.,-1.) + s(1.,-1.) + s(-1.,1.) + s(1.,1.)) * 0.125
            + (s(-2.,0.) + s(2.,0.) + s(0.,-2.) + s(0.,2.)) * 0.0625 + (s(-2.,-2.) + s(2.,-2.) + s(-2.,2.) + s(2.,2.)) * 0.03125;
          gl_FragColor = vec4(c, 1.0); }`,
    });
    const up = new THREE.ShaderMaterial({
      vertexShader, depthTest: false, depthWrite: false, transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
      uniforms: { t: { value: null }, px: { value: new THREE.Vector2() } },
      fragmentShader: `varying vec2 vUv; uniform sampler2D t; uniform vec2 px;
        vec3 s(float x, float y) { return texture2D(t, vUv + vec2(x, y) * px).rgb; }
        void main() { gl_FragColor = vec4((s(0.,0.) * 4.0 + (s(-1.,0.) + s(1.,0.) + s(0.,-1.) + s(0.,1.)) * 2.0 + s(-1.,-1.) + s(1.,-1.) + s(-1.,1.) + s(1.,1.)) / 16.0, 1.0); }`,
    });
    const out = new THREE.ShaderMaterial({
      vertexShader, depthTest: false, depthWrite: false, blending: THREE.NoBlending, uniforms: { t: { value: null }, b: { value: null }, k: { value: 0 } },
      fragmentShader: `varying vec2 vUv; uniform sampler2D t, b; uniform float k;
        vec3 show(vec3 x) {
          #ifdef TONE_MAPPING
            x = toneMapping(x);
          #endif
          return linearToOutputTexel(vec4(x, 1.0)).rgb; }
        // Colour is graded before it is thinned out, or soft edges would turn into bright rims. Glow is then added on top.
        void main() { vec4 c = texture2D(t, vUv); vec3 glow = texture2D(b, vUv).rgb * k;
          gl_FragColor = vec4(show(c.rgb / max(c.a, 0.001)) * c.a + max(show(c.rgb + glow) - show(c.rgb), 0.0), c.a); }`,
    });
    const main = make(4);
    main.depthTexture = new THREE.DepthTexture(1, 1, THREE.UnsignedIntType);
    const gold = new THREE.ShaderMaterial({
      vertexShader, fragmentShader: goldShader, depthTest: false, depthWrite: false, blending: THREE.NoBlending, toneMapped: false,
      uniforms: { t: { value: null }, tMain: { value: null }, tDepth: { value: null }, tFluid: { value: null }, px: { value: new THREE.Vector2() }, uT: { value: 0 }, uTan: { value: 1 }, uAspect: { value: 1 }, uNear: { value: 0.1 }, uFar: { value: 1000 }, uFloorY: { value: 0 }, uMirror: { value: 1 }, uOn: { value: 0 } },
    });
    return { main, mixed: make(), gold, spot: new THREE.Vector3(), mips: Array.from({ length: MIPS }, () => make()), down, up, out, quad: new FullScreenQuad(), size: new THREE.Vector2() };
  }, []);
  useEffect(() => () => { p.main.dispose(); p.mixed.dispose(); p.gold.dispose(); p.mips.forEach((m) => m.dispose()); p.down.dispose(); p.up.dispose(); p.out.dispose(); p.quad.dispose(); }, [p]);

  const pace = useRef({ sum: 0, n: 0, seen: 0 });
  useFrame(({ gl, scene, camera, clock }, raw) => {
    if (getPose().still) { gl.setRenderTarget(null); gl.render(scene, camera); return; }
    // On a slow machine draw fewer pixels rather than fewer frames.
    if (raw < 0.2) { pace.current.sum += raw; pace.current.n++; }
    if (pace.current.n === 90) {
      const mean = pace.current.sum / 90, now = gl.getPixelRatio();
      if (mean > 0.021 && now > 0.8) setDpr(Math.max(0.75, now * 0.8));
      pace.current.sum = pace.current.n = 0;
    }
    gl.getDrawingBufferSize(p.size);
    if (p.main.width !== p.size.x || p.main.height !== p.size.y) {
      p.main.setSize(p.size.x, p.size.y); p.mixed.setSize(p.size.x, p.size.y);
      p.mips.forEach((m, i) => m.setSize(Math.max(1, p.size.x >> (i + 1)), Math.max(1, p.size.y >> (i + 1))));
    }
    const pass = (mat: THREE.ShaderMaterial, from: THREE.WebGLRenderTarget, to: THREE.WebGLRenderTarget | null) => {
      mat.uniforms.t.value = from.texture;
      mat.uniforms.px?.value.set(1 / from.width, 1 / from.height);
      p.quad.material = mat; gl.setRenderTarget(to); p.quad.render(gl);
    };
    // Prepare the hidden parts early, so the gold does not stutter when it first appears.
    if (++pace.current.seen === 20) { gl.setRenderTarget(p.main); gl.compile(scene, camera); }
    gl.setRenderTarget(p.main); gl.clear(); gl.render(scene, camera);
    const auto = gl.autoClear;
    gl.autoClear = false;
    const cam = camera as THREE.PerspectiveCamera, g = p.gold.uniforms;
    g.tMain.value = p.main.texture; g.tDepth.value = p.main.depthTexture; g.tFluid.value = shared.fluid; g.uOn.value = shared.fluid ? 1 : 0;
    g.uT.value = clock.elapsedTime; g.uTan.value = Math.tan((cam.fov * Math.PI) / 360); g.uAspect.value = cam.aspect; g.uNear.value = cam.near; g.uFar.value = cam.far;
    g.uFloorY.value = p.spot.set(0, shared.floor, 0).project(cam).y * 0.5 + 0.5; g.uMirror.value = (1 - shared.focus) * (getPose().gallery >= 0 ? 0.3 : 1);
    p.quad.material = p.gold; g.px.value.set(2 / p.size.x, 2 / p.size.y); gl.setRenderTarget(p.mixed); p.quad.render(gl);
    p.mips.forEach((m, i) => { p.down.uniforms.first.value = i ? 0 : 1; pass(p.down, i ? p.mips[i - 1] : p.mixed, m); });
    for (let i = MIPS - 1; i > 0; i--) pass(p.up, p.mips[i], p.mips[i - 1]);
    p.out.uniforms.b.value = p.mips[0].texture;
    p.out.uniforms.k.value = THREE.MathUtils.lerp(0.03, 0.13, shared.dusk.value) * (1 + shared.flash * 1.6);
    pass(p.out, p.mixed, null);
    gl.autoClear = auto;
  }, 1);
  return null;
}
