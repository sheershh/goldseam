import * as THREE from "three";
import type { Etch } from "@/lib/run";
import { NOISE } from "./shaders";

const COLS = 6, ROWS = 5;

/** Draws each shard's source code into one texture. This is real code from the repository being repaired. */
export function etchAtlas(etch: Etch[], cell: number) {
  const canvas = document.createElement("canvas");
  canvas.width = COLS * cell; canvas.height = ROWS * cell;
  const c = canvas.getContext("2d")!;
  c.fillStyle = "#000"; c.fillRect(0, 0, canvas.width, canvas.height);
  c.fillStyle = "#fff"; c.textBaseline = "top";
  const mono = getComputedStyle(document.documentElement).getPropertyValue("--mono") || "monospace";
  etch.slice(0, COLS * ROWS).forEach((e, i) => {
    const x = (i % COLS) * cell, y = Math.floor(i / COLS) * cell, u = cell / 512;
    c.save(); c.beginPath(); c.rect(x + 2, y + 2, cell - 4, cell - 4); c.clip();
    c.font = `600 ${27 * u}px ${mono}, monospace`;
    c.fillText(e.path.split("/").slice(-2).join("/"), x + 18 * u, y + 20 * u);
    c.font = `500 ${18 * u}px ${mono}, monospace`;
    // Shared indentation is dropped so that more of each line fits on the shard.
    const lines = e.code.split("\n"), pad = Math.min(...lines.filter((l) => l.trim()).map((l) => l.search(/\S/)), 40);
    lines.forEach((l, n) => {
      c.globalAlpha = 0.55; c.fillText(String(e.from + n), x + 18 * u, y + (68 + n * 28) * u);
      c.globalAlpha = 1; c.fillText(l.slice(pad), x + 68 * u, y + (68 + n * 28) * u);
    });
    c.restore();
  });
  const t = new THREE.CanvasTexture(canvas);
  t.anisotropy = 8; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}
const blank = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
blank.needsUpdate = true;

export type GlazeUniforms = ReturnType<typeof glazeUniforms>;
export function glazeUniforms(dusk: { value: number }) {
  return {
    uGlow: { value: 0 }, uBug: { value: 0 }, uDusk: dusk, uHeat: { value: 0 }, uAtlas: { value: blank as THREE.Texture }, uCell: { value: new THREE.Vector2() },
    uMid: { value: new THREE.Vector3() }, uSide: { value: new THREE.Vector3(1, 0, 0) }, uUp: { value: new THREE.Vector3(0, 1, 0) }, uOut: { value: new THREE.Vector3(0, 0, 1) }, uHalf: { value: 0 },
  };
}

/** Lapis glaze: deep blue with darker clouds and flecks of gold, and gold lettering cut into the outside. */
export function glazeMaterial(uniforms: GlazeUniforms) {
  const m = new THREE.MeshPhysicalMaterial({
    color: 0x0a2a9c, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.08, iridescence: 0.35, iridescenceIOR: 1.7,
    iridescenceThicknessMinimum: 180, iridescenceThicknessMaximum: 420, side: THREE.DoubleSide,
  });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniforms);
    s.vertexShader = s.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vObj; varying float vFace; uniform vec3 uOut;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvObj = position; vFace = dot(normal, uOut);");
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", `#include <common>
        varying vec3 vObj; varying float vFace;
        uniform float uGlow, uBug, uDusk, uHeat, uHalf; uniform sampler2D uAtlas; uniform vec2 uCell; uniform vec3 uMid, uSide, uUp;
        float gEtch = 0.0;
        ${NOISE}`)
      .replace("#include <color_fragment>", `#include <color_fragment>
        float cloud = fbm(vObj * 2.3 + 4.0), grit = vnoise(vObj * 60.0);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.0, 0.012, 0.11), smoothstep(0.42, 0.7, cloud) * 0.9);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.75, 0.5, 0.16), smoothstep(0.88, 0.97, grit) * 0.7);
        vec2 cell = vec2(dot(vObj - uMid, uSide), -dot(vObj - uMid, uUp)) / max(uHalf, 0.001) * 0.5 + 0.5;
        vec2 uv = (uCell + cell) / vec2(${COLS}.0, ${ROWS}.0);
        vec2 inside = step(vec2(0.012), cell) * step(cell, vec2(0.988));
        gEtch = texture2D(uAtlas, vec2(uv.x, 1.0 - uv.y)).r * inside.x * inside.y * step(0.0, vFace) * step(0.001, uHalf);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.13, 0.002, 0.006), uBug * 0.85);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.92, 0.6, 0.2), gEtch * (0.55 + 0.45 * uGlow));`)
      .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor + (fbm(vObj * 7.0) - 0.5) * 0.35, 0.3, gEtch);")
      .replace("#include <metalnessmap_fragment>", "#include <metalnessmap_fragment>\nmetalnessFactor = mix(metalnessFactor, 0.85, gEtch);")
      .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>
        vec3 q = vObj * 26.0; float n0 = vnoise(q);
        vec3 bump = vec3(vnoise(q + vec3(0.2,0,0)) - n0, vnoise(q + vec3(0,0.2,0)) - n0, vnoise(q + vec3(0,0,0.2)) - n0);
        normal = normalize(normal - normalMatrix2(bump) * 0.5 * (1.0 - gEtch));`)
      .replace("void main() {", "uniform mat3 normalMatrix;\nvec3 normalMatrix2(vec3 v) { return normalMatrix * v; }\nvoid main() {")
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
        float rim = pow(1.0 - abs(dot(normalize(vViewPosition), normal)), 2.5);
        vec3 lit = mix(vec3(1.0, 0.56, 0.14), vec3(1.0, 0.13, 0.03), uBug);
        totalEmissiveRadiance += lit * (gEtch * (uGlow * mix(0.9, 2.6, uDusk) + uDusk * 0.10) + rim * uGlow * mix(0.35, 0.5, uDusk) + uBug * uGlow * 0.05);
        // Light thrown on the glaze by gold still running through the cracks.
        totalEmissiveRadiance += vec3(1.0, 0.42, 0.08) * uHeat * (0.01 + 0.2 * rim);`);
  };
  m.customProgramCacheKey = () => "glaze";
  return m;
}

export type SeamUniforms = { uFlow: { value: number }; uDusk: { value: number }; uCool: { value: number } };
export function goldMaterial(uniforms: SeamUniforms) {
  const m = new THREE.MeshStandardMaterial({ color: 0xffb640, metalness: 1, roughness: 0.2, side: THREE.DoubleSide });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniforms);
    s.vertexShader = s.vertexShader
      .replace("#include <common>", "#include <common>\nattribute vec3 aOffset; attribute float aDist; uniform float uFlow; varying float vHot; varying float vBehind;")
      .replace("#include <begin_vertex>", `
        float lead = uFlow * 1.12 - aDist;
        float grow = smoothstep(0.0, 0.05, lead);
        float swell = exp(-pow((lead - 0.045) * 26.0, 2.0)) * step(0.001, uFlow) * step(uFlow, 0.999);
        vHot = swell; vBehind = lead; vec3 transformed = position + aOffset * grow * (1.0 + 1.3 * swell);`);
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying float vHot; varying float vBehind; uniform float uDusk, uCool;")
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
        // Fresh gold is white hot at the front and cools to metal behind it.
        float ember = exp(-max(vBehind, 0.0) * 3.2) * (1.0 - uCool);
        totalEmissiveRadiance += vec3(1.0, 0.42, 0.07) * (vHot * (1.0 - uCool) * mix(1.6, 7.0, uDusk) + ember * mix(0.3, 2.4, uDusk)) + vec3(1.0, 0.5, 0.12) * mix(0.10, 0.2, uDusk);`);
  };
  m.customProgramCacheKey = () => "gold";
  return m;
}
