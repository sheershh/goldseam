/** Liquid gold: droplets moved on the graphics chip, then drawn as one smooth surface. */
export const ROLE = /* glsl */ `
float role(float r, float k) { return fract(sin(r * 917.31 + k * 78.233) * 43758.5453); }
`;

export const simShader = /* glsl */ `
precision highp float;
layout(location = 0) out vec4 oPos;
layout(location = 1) out vec4 oVel;
in vec2 vUv;
uniform sampler2D tPos, tVel, tWord, tSeam;
uniform float uDt, uT, uWord, uRiver, uFlow, uHold, uFloor, uAgentR, uBowlScale, uMouseOn, uCalm;
uniform mat4 uGroup;
uniform vec3 uAgent, uBowl, uMouse, uMouseV, uWordAt;
uniform vec4 uBurst;
${ROLE}
vec3 ball(float a, float b, float c) { float z = a * 2.0 - 1.0, t = b * 6.2831853; return vec3(sqrt(1.0 - z * z) * vec2(cos(t), sin(t)), z) * pow(c, 0.3333); }
void main() {
  vec4 P = texture(tPos, vUv), V = texture(tVel, vUv);
  vec3 p = P.xyz, v = V.xyz, T;
  float r = P.w, a = role(r, 1.0), b = role(r, 2.0), c = role(r, 3.0), part = role(r, 5.0), k = 9.0, stir = 0.13;
  vec3 puff = ball(a, b, c);
  if (uWord > 0.5) { T = texture(tWord, vUv).xyz * uWordAt.z + vec3(uWordAt.xy, 0.0); k = 24.0; stir = 0.10; }
  else if (uRiver > 0.5) {
    float x = fract(r + uT * 0.02) * 14.0 - 7.0;
    T = vec3(x, uFloor + 0.05 + 0.05 * sin(x * 2.3 + uT * 1.3), -1.5 + sin(x * 0.7 + uT * 0.35) * 0.3 + (a - 0.5) * (0.22 + 0.16 * sin(x * 1.7 - uT * 0.5)));
    if (abs(T.x - p.x) > 9.0) { p = T; v = vec3(0.0); }
  } else if (part < 0.09) { T = uAgent + puff * uAgentR * (1.0 + 0.35 * sin(uT * 1.7 + puff.x * 4.0)); k = 16.0; }
  else {
    // Two ribbons in orbit around the bowl.
    float lane = floor(a * 2.0), q = r * 6.2831853 * 1.0 + uT * (0.34 + 0.1 * lane) * (lane == 1.0 ? -1.0 : 1.0), R = 1.62 + 0.24 * lane + 0.13 * sin(q * 3.0 + uT * 0.8 + lane * 2.0);
    vec3 o = vec3(cos(q) * R, 0.16 * sin(q * 2.0 + uT * 0.6 + lane), sin(q) * R) + puff * (0.012 + 0.034 * pow(0.5 + 0.5 * sin(q * 2.0 - uT * 0.9 + lane), 2.0));
    float t1 = 0.3 - lane * 0.78, t2 = 0.5 + lane * 1.4;
    o.xy = mat2(cos(t1), sin(t1), -sin(t1), cos(t1)) * o.xy;
    o.yz = mat2(cos(t2 * 0.25), sin(t2 * 0.25), -sin(t2 * 0.25), cos(t2 * 0.25)) * o.yz;
    T = uBowl + o * uBowlScale;
  }
  vec4 s = texture(tSeam, vUv);
  if (uWord < 0.5 && uRiver < 0.5 && uFlow > 0.001 && part < 0.8 && s.w < uFlow * 1.12) { T = (uGroup * vec4(s.xyz * 1.004, 1.0)).xyz; k = 46.0; stir = 0.03; }
  if (role(r, 7.0) < 0.05 && uMouseOn > 0.5) { T = uMouse + puff * 0.06; k = 30.0 * (0.25 + b); stir = 0.4; }

  // Far droplets pull no harder than near ones, so they arrive as streams instead of snapping into place.
  vec3 to = T - p; float far = length(to);
  // Whatever was thrown hard is loose until it slows down. The rest keeps its shape.
  float loose = smoothstep(0.62, 0.95, V.w) * step(0.5, uWord);
  k *= (0.55 + 0.9 * c) * uHold * (1.0 - 0.93 * loose);
  v += to * min(1.0, 1.3 / max(far, 0.001)) * k * uDt;
  vec3 w = p * 2.1 + uT * vec3(0.31, -0.27, 0.23);
  v += (vec3(sin(w.z) + cos(w.y), sin(w.x) + cos(w.z), sin(w.y) + cos(w.x)) + 0.6 * vec3(sin(w.z * 2.3), sin(w.x * 2.7), sin(w.y * 2.5))) * stir * uDt * uCalm * (1.0 + min(far, 2.0) * 2.0);

  vec2 m = p.xy - uMouse.xy; float near = exp(-dot(m, m) / 0.045) * uMouseOn;
  v += (uMouseV * 9.0 + vec3(m, 0.12) * length(uMouseV) * 14.0) * near * uDt;
  vec3 d = p - uBurst.xyz + (puff * 0.25); d.z += 0.12;
  v += normalize(d + 1e-4) * uBurst.w * exp(-dot(d.xy, d.xy) * 1.5) * (0.25 + b * b * 1.2);
  v.y -= 5.5 * max(1.0 - uHold, loose * 0.7) * uDt;
  v *= exp(-mix(0.5, 1.35 * sqrt(k + 0.01), uHold) * uDt);
  p += v * uDt;
  if (p.y < uFloor + 0.015) { p.y = uFloor + 0.015 + 0.02 * c; v.y *= -0.28; v.xz *= 0.96; }
  float speed = length(v);
  float heat = max(V.w * exp(-0.9 * uDt), clamp((speed - 0.5) * 0.3, 0.0, 1.0));
  oPos = vec4(p, r); oVel = vec4(v, heat);
}`;

export const splatVertex = /* glsl */ `
attribute vec2 ref;
uniform sampler2D tPos, tVel; uniform float uSize, uResY, uSettled, uWord, uRiver;
varying float vZ, vR, vHeat;
${ROLE}
void main() {
  vec4 P = texture2D(tPos, ref); float r = P.w;
  vec4 m = viewMatrix * vec4(P.xyz, 1.0);
  vR = uSize * (0.7 + 0.7 * role(r, 4.0));
  // Once a crack is full the solid seam takes over from the droplets that filled it.
  if (uWord < 0.5 && uRiver < 0.5 && role(r, 5.0) < 0.8 && role(r, 7.0) >= 0.05) vR *= 1.0 - uSettled;
  vZ = m.z + 6.4; vHeat = texture2D(tVel, ref).w;
  // Fast liquid tears into finer drops.
  vR *= mix(1.0, 0.58, vHeat);
  gl_Position = projectionMatrix * m;
  gl_PointSize = vR * projectionMatrix[1][1] * uResY / max(-m.z, 0.5);
  if (vR < 0.002) gl_Position = vec4(9.0, 9.0, 9.0, 1.0);
}`;
export const splatFragment = /* glsl */ `
varying float vZ, vR, vHeat;
void main() {
  vec2 q = gl_PointCoord * 2.0 - 1.0; float d = dot(q, q); if (d > 1.0) discard;
  float g = (1.0 - d) * (1.0 - d), z = vZ + vR * sqrt(1.0 - d);
  // Nearer droplets count for more, so the front of the liquid hides the back.
  float w = g * exp(clamp(z * 2.4, -4.0, 4.0));
  gl_FragColor = vec4(w * z, w, g, w * vHeat);
}`;

/** Shades the droplets as one body of molten metal and lays it over the scene, with its reflection in the water. */
export const goldShader = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tMain, tDepth, tFluid; uniform vec2 px; uniform float uT, uTan, uAspect, uNear, uFar, uFloorY, uMirror, uOn;
vec4 field(vec2 uv) { vec4 f = texture2D(tFluid, uv); return vec4(f.x / max(f.y, 1e-4), f.z, f.w / max(f.y, 1e-4), 0.0); }
float body(vec4 f) { return f.x + 0.075 * (1.0 - exp(-f.y * 0.32)) + 0.011 * sqrt(f.y); }
vec3 room(vec3 r) {
  float t = uT * 0.12;
  vec3 c = mix(vec3(0.010, 0.006, 0.012), vec3(0.20, 0.15, 0.12), smoothstep(-0.5, 1.0, r.y));
  c += vec3(1.0, 0.93, 0.8) * 1.9 * smoothstep(0.70, 0.90, dot(r, normalize(vec3(-0.55, 0.75, 0.5))));
  c += vec3(1.0, 0.9, 0.75) * 1.5 * exp(-pow((r.x * 0.9 + r.y * 0.35 - 0.62) * 11.0, 2.0)) * smoothstep(-0.6, 0.2, r.y);
  c += vec3(1.0, 0.75, 0.5) * 0.55 * smoothstep(0.45, 1.0, sin(r.y * 7.0 + r.x * 3.5 + t * 6.0 + sin(r.x * 5.0 - t * 4.0)));
  c += vec3(0.12, 0.28, 1.0) * 0.55 * smoothstep(0.55, 0.95, dot(r, normalize(vec3(0.75, -0.55, 0.1))));
  return c;
}
vec4 gold(vec2 uv, out float z) {
  vec4 f = field(uv); z = f.x;
  float on = smoothstep(0.26, 0.42, f.y); if (on < 0.004) return vec4(0.0);
  float s = 2.0 * (6.4 - f.x) * uTan * px.y * 2.0;
  float l = body(field(uv - vec2(px.x, 0.0))), r = body(field(uv + vec2(px.x, 0.0))), d = body(field(uv - vec2(0.0, px.y))), u = body(field(uv + vec2(0.0, px.y)));
  vec3 n = normalize(vec3((l - r) / s, (d - u) / s, 1.0));
  vec3 v = normalize(vec3((0.5 - uv.x) * 2.0 * uTan * uAspect, (0.5 - uv.y) * 2.0 * uTan, 1.0));
  float fr = pow(1.0 - max(dot(n, v), 0.0), 3.0);
  vec3 c = room(reflect(-v, n)) * mix(vec3(1.0, 0.60, 0.17), vec3(1.0, 0.86, 0.6), fr);
  c += vec3(0.115, 0.043, 0.004) * (0.6 + 0.4 * n.y);
  c += vec3(1.0, 0.3, 0.03) * f.z * f.z * 0.15 * (0.3 + 0.7 * n.z);
  return vec4(c, on);
}
void main() {
  vec4 c = texture2D(tMain, vUv);
  if (uOn > 0.5) {
    float raw = texture2D(tDepth, vUv).x, eye = uNear * uFar / (uFar - raw * (uFar - uNear)), z;
    float below = uFloorY - vUv.y;
    if (below > 0.0 && uMirror > 0.0) {
      vec2 q = vec2(vUv.x + sin(below * 90.0 - uT * 1.6 + vUv.x * 14.0) * 0.0045 * (0.4 + below * 5.0), uFloorY + below * 0.92 + sin(below * 60.0 + uT) * 0.003);
      float zm; vec4 g = gold(q, zm);
      float k = g.a * 0.5 * exp(-below * 4.2) * uMirror * smoothstep(4.3, 5.6, eye);
      c.rgb = c.rgb * (1.0 - k * 0.6) + g.rgb * k; c.a = max(c.a, k);
    }
    vec4 g = gold(vUv, z);
    float shown = g.a * smoothstep(-0.05, 0.03, eye - (6.4 - z));
    c = vec4(mix(c.rgb, g.rgb, shown), mix(c.a, 1.0, shown));
  }
  gl_FragColor = c;
}`;
