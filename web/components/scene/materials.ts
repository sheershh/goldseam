import * as THREE from "three";
import type { Etch } from "@/lib/run";
import { NOISE } from "./shaders";
import type { Shared } from "./shared";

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
export function glazeUniforms({ dusk, lamp }: Pick<Shared, "dusk" | "lamp">) {
  return {
    uGlow: { value: 0 }, uBug: { value: 0 }, uDusk: dusk, uLamp: lamp, uHeat: { value: 0 }, uAtlas: { value: blank as THREE.Texture }, uCell: { value: new THREE.Vector2() },
    uMid: { value: new THREE.Vector3() }, uSide: { value: new THREE.Vector3(1, 0, 0) }, uUp: { value: new THREE.Vector3(0, 1, 0) }, uOut: { value: new THREE.Vector3(0, 0, 1) }, uHalf: { value: 0 },
  };
}

/** The halos of yohen tenmoku, the rarest of the black tea bowls: pale spots, each inside a ring of blue and violet. */
const YOHEN = /* glsl */ `
vec3 h33(vec3 p) { return fract(sin(vec3(dot(p, vec3(127.1, 311.7, 74.7)), dot(p, vec3(269.5, 183.3, 246.1)), dot(p, vec3(113.5, 271.9, 124.6)))) * 43758.5453); }
vec4 yohen(vec3 p, float turn) {
  vec3 col = vec3(0.0); float spot = 0.0;
  vec3 q = p * 8.4 + (fbm(p * 5.0) - 0.5) * 0.9, i = floor(q), f = fract(q);
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) for (int z = -1; z <= 1; z++) {
    vec3 g = vec3(float(x), float(y), float(z)), r = h33(i + g);
    if (r.x < 0.4 + 0.45 * smoothstep(0.42, 0.6, fbm(p * 1.7 + 11.0))) continue;
    float size = 0.1 + 0.36 * r.y * r.y * r.y, d = length(g + 0.15 + 0.7 * h33(i + g + 9.0) - f) / size;
    float ring = smoothstep(0.62, 0.95, d) * smoothstep(2.1, 1.0, d);
    float hue = d * 0.9 + turn * 1.5 + r.z * 0.7;
    col += ring * mix(mix(vec3(0.03, 0.15, 0.72), vec3(0.06, 0.5, 0.62), smoothstep(0.9, 0.2, hue - 0.7)), vec3(0.2, 0.09, 0.62), smoothstep(1.3, 2.4, hue));
    spot = max(spot, smoothstep(0.85, 0.55, d));
  }
  return vec4(col, spot);
}`;

/** Tenmoku glaze: near black, rust where it breaks, blue halos inside, and gold lettering cut into the outside. */
export function glazeMaterial(uniforms: GlazeUniforms) {
  const m = new THREE.MeshPhysicalMaterial({
    color: 0x131415, roughness: 0.34, clearcoat: 0.7, clearcoatRoughness: 0.16, iridescence: 0.55, iridescenceIOR: 1.7,
    iridescenceThicknessMinimum: 180, iridescenceThicknessMaximum: 420, side: THREE.DoubleSide,
  });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniforms);
    s.vertexShader = s.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vObj; varying float vFace; varying float vIn; uniform vec3 uOut;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvObj = position; vFace = dot(normal, uOut); vIn = -dot(normal, normalize(position - vec3(0.0, 0.75, 0.0)));");
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", `#include <common>
        varying vec3 vObj; varying float vFace; varying float vIn;
        uniform float uGlow, uBug, uDusk, uHeat, uHalf; uniform vec3 uLamp; uniform sampler2D uAtlas; uniform vec2 uCell; uniform vec3 uMid, uSide, uUp;
        float gEtch = 0.0; vec4 gYohen = vec4(0.0); float gIn = 0.0;
        ${NOISE}
        ${YOHEN}`)
      .replace("#include <color_fragment>", `#include <color_fragment>
        float cloud = fbm(vObj * 2.3 + 4.0), grit = vnoise(vObj * 60.0);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.105, 0.036, 0.018), smoothstep(0.5, 0.74, cloud) * 0.85);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.10, 0.115, 0.108), smoothstep(0.82, 0.95, grit) * 0.6);
        gIn = smoothstep(-0.05, 0.25, vIn);
        gYohen = yohen(vObj, 1.0 - abs(dot(normalize(vViewPosition), normalize(vNormal)))) * mix(0.16, 1.0, gIn);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.34, 0.36, 0.33), gYohen.a * 0.6);
        vec2 cell = vec2(dot(vObj - uMid, uSide), -dot(vObj - uMid, uUp)) / max(uHalf, 0.001) * 0.5 + 0.5;
        vec2 uv = (uCell + cell) / vec2(${COLS}.0, ${ROWS}.0);
        vec2 inside = step(vec2(0.012), cell) * step(cell, vec2(0.988));
        gEtch = texture2D(uAtlas, vec2(uv.x, 1.0 - uv.y)).r * inside.x * inside.y * step(0.0, vFace) * step(0.001, uHalf);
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
        // Halos and lettering wake up where the visitor's light falls.
        float lamp = exp(-dot(vViewPosition + uLamp, vViewPosition + uLamp) * 1.5) * uDusk;
        totalEmissiveRadiance += gYohen.rgb * (0.07 + 0.42 * gIn * (0.3 + 1.2 * lamp)) + vec3(1.0, 0.56, 0.14) * gEtch * lamp * 0.8;
        // Light thrown on the glaze by gold still running through the cracks.
        totalEmissiveRadiance += vec3(1.0, 0.42, 0.08) * uHeat * (0.03 + 0.25 * rim);`);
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
