/** The studio every gold surface reflects. Written once so the blob, seams and pool agree. */
export const STUDIO = /* glsl */ `
uniform float uDusk;
vec3 studio(vec3 d) {
  vec3 c = mix(vec3(0.05, 0.075, 0.065), vec3(0.42, 0.52, 0.47), smoothstep(-0.5, 0.9, d.y));
  float key = smoothstep(0.55, 0.75, dot(d, normalize(vec3(-0.65, 0.7, 0.45))));
  float strip = smoothstep(0.10, 0.02, abs(d.x - 0.72)) * smoothstep(-0.35, 0.1, d.y) * smoothstep(0.95, 0.5, d.y);
  float back = smoothstep(0.8, 0.95, dot(d, normalize(vec3(0.2, 0.35, -1.0))));
  vec3 day = c + vec3(1.0, 0.97, 0.9) * key * 3.2 + vec3(1.0) * strip * 2.6 + vec3(0.9, 1.0, 0.95) * back * 1.8;
  vec3 night = vec3(0.012, 0.018, 0.017) + vec3(0.55, 0.75, 0.8) * (strip * 0.7 + back * 0.5) + vec3(1.0, 0.8, 0.55) * key * 0.5;
  return mix(day, night, uDusk);
}
`;

export const NOISE = /* glsl */ `
float h13(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float vnoise(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(h13(i), h13(i + vec3(1,0,0)), f.x), mix(h13(i + vec3(0,1,0)), h13(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(h13(i + vec3(0,0,1)), h13(i + vec3(1,0,1)), f.x), mix(h13(i + vec3(0,1,1)), h13(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float fbm(vec3 p) { return vnoise(p) * 0.55 + vnoise(p * 2.1 + 7.0) * 0.28 + vnoise(p * 4.3 + 3.0) * 0.17; }
`;

export const DROPS = 12;

/** The pool: a mirror bent by rings. Each ring starts where a drop landed or the pointer moved. */
export const poolShader = {
  name: "Pool",
  uniforms: {
    color: { value: null },
    tDiffuse: { value: null },
    textureMatrix: { value: null },
    uDrops: { value: [] as unknown[] },
    uTime: { value: 0 },
    uTint: { value: null },
    uDusk: { value: 0 },
  },
  vertexShader: /* glsl */ `
    uniform mat4 textureMatrix; varying vec4 vUvP; varying vec3 vW;
    void main() { vUvP = textureMatrix * vec4(position, 1.0); vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse; uniform vec4 uDrops[${DROPS}]; uniform float uTime; uniform vec3 uTint;
    varying vec4 vUvP; varying vec3 vW;
    ${STUDIO}
    void main() {
      vec2 g = vec2(0.0);
      for (int i = 0; i < ${DROPS}; i++) {
        float age = uTime - uDrops[i].z; if (age < 0.0 || age > 5.0) continue;
        vec2 v = vW.xz - uDrops[i].xy; float r = length(v) + 1e-4, front = age * 1.15;
        float env = exp(-pow((r - front) * 3.2, 2.0)) * exp(-age * 0.95) * uDrops[i].w;
        g += v / r * cos((r - front) * 24.0) * env;
      }
      g += 0.035 * vec2(sin(vW.x * 2.3 + uTime * 0.5 + vW.z), cos(vW.z * 2.7 - uTime * 0.4 + vW.x));
      vec3 n = normalize(vec3(-g.x * 0.55, 1.0, -g.y * 0.55));
      vec3 v = normalize(cameraPosition - vW);
      vec2 uv = vUvP.xy / vUvP.w + n.xz * 0.11;
      vec4 mirror = texture2D(tDiffuse, uv);
      float fres = 0.16 + 0.84 * pow(1.0 - max(dot(n, v), 0.0), 3.0);
      vec3 sky = studio(reflect(-v, n));
      vec3 base = mix(uTint, vec3(0.0015, 0.002, 0.006), uDusk) * (0.72 + 0.5 * n.x + 0.3 * n.z);
      vec3 col = mix(base, mix(base * 1.15, sky * mix(uTint * 1.5, vec3(0.12, 0.14, 0.24), uDusk), 0.35), fres);
      col = mix(col, mirror.rgb, mirror.a * mix(0.35 + 0.5 * fres, 0.5 + 0.45 * fres, uDusk));
      float a = smoothstep(3.6, 0.9, length(vW.xz * vec2(1.0, 1.25)));
      gl_FragColor = vec4(col, a * a);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
};
