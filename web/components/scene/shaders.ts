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

export const BALLS = 7;

export const blobVertex = /* glsl */ `
varying vec3 vWorld;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

export const blobFragment = /* glsl */ `
uniform vec4 uBalls[${BALLS}];
uniform float uTime, uMolten;
uniform vec4 uBound;
uniform mat4 uViewProj;
varying vec3 vWorld;
${STUDIO}
float smin(float a, float b, float k) { float h = max(k - abs(a - b), 0.0) / k; return min(a, b) - h * h * k * 0.25; }
float map(vec3 p) {
  float d = 1e3;
  for (int i = 0; i < ${BALLS}; i++) if (uBalls[i].w > 0.001) d = smin(d, length(p - uBalls[i].xyz) - uBalls[i].w, 0.2);
  return d + (sin(p.x * 13.0 + uTime * 2.1) * sin(p.y * 11.0 - uTime * 1.7) * sin(p.z * 12.0 + uTime * 1.3)) * 0.009;
}
void main() {
  vec3 ro = cameraPosition, rd = normalize(vWorld - cameraPosition);
  vec3 oc = ro - uBound.xyz;
  float b = dot(oc, rd), c = dot(oc, oc) - uBound.w * uBound.w, h = b * b - c;
  if (h < 0.0) discard;
  h = sqrt(h);
  float t = max(-b - h, 0.0), end = -b + h, d = 1.0;
  for (int i = 0; i < 56; i++) { d = map(ro + rd * t); if (d < 0.0015 || t > end) break; t += d * 0.9; }
  if (d > 0.006) discard;
  vec3 p = ro + rd * t;
  vec2 e = vec2(0.004, -0.004);
  vec3 n = normalize(e.xyy * map(p + e.xyy) + e.yyx * map(p + e.yyx) + e.yxy * map(p + e.yxy) + e.xxx * map(p + e.xxx));
  float f = pow(1.0 - max(dot(n, -rd), 0.0), 4.0);
  vec3 gold = mix(vec3(1.0, 0.63, 0.19), vec3(1.0, 0.86, 0.55), f);
  vec3 col = studio(reflect(rd, n)) * gold;
  col += vec3(0.30, 0.12, 0.01) * (0.6 + 0.4 * n.y) * (1.0 - 0.6 * uDusk);
  // Molten: hottest where it faces us, darker skin sliding over the surface.
  float skin = 0.65 + 0.35 * sin(p.x * 17.0 + uTime * 1.4) * sin(p.y * 15.0 - uTime * 1.1) * sin(p.z * 16.0 + uTime);
  col += mix(vec3(1.0, 0.20, 0.02), vec3(1.0, 0.55, 0.16), pow(max(dot(n, -rd), 0.0), 1.5)) * skin * uMolten;
  gl_FragColor = vec4(col, 1.0);
  vec4 clip = uViewProj * vec4(p, 1.0);
  gl_FragDepth = clamp(clip.z / clip.w * 0.5 + 0.5, 0.0, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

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
      vec3 base = mix(uTint, vec3(0.006, 0.010, 0.009), uDusk) * (0.72 + 0.5 * n.x + 0.3 * n.z);
      vec3 col = mix(base, mix(base * 1.15, sky * mix(uTint * 1.5, vec3(0.5), uDusk), 0.35), fres);
      col = mix(col, mirror.rgb, mirror.a * mix(0.35 + 0.5 * fres, 0.5 + 0.45 * fres, uDusk));
      float a = smoothstep(3.6, 0.9, length(vW.xz * vec2(1.0, 1.25)));
      gl_FragColor = vec4(col, a * a);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
};
