/** Small synthesised sounds: ceramic, a drop, and gold. Nothing plays until the visitor turns it on. */
let ctx: AudioContext | null = null;
let out: GainNode | null = null;
let last = 0;

export function setSound(on: boolean) {
  if (on && !ctx) {
    ctx = new AudioContext();
    out = ctx.createGain();
    // A short synthetic room, so the sounds sit in the same space as the picture.
    const room = ctx.createConvolver(), n = ctx.sampleRate * 1.8, buf = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let c = 0; c < 2; c++) { const d = buf.getChannelData(c); for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n) ** 3.2; }
    room.buffer = buf;
    const wet = ctx.createGain(); wet.gain.value = 0.35;
    out.connect(ctx.destination); out.connect(room).connect(wet).connect(ctx.destination);
  }
  if (on) void ctx?.resume();
  out?.gain.setTargetAtTime(on ? 0.5 : 0, ctx!.currentTime, 0.05);
}

function ping(freq: number, at: number, len: number, vol: number, type: OscillatorType = "sine") {
  if (!ctx || !out) return;
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.value = freq;
  g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(vol, at + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, at + len);
  o.connect(g).connect(out); o.start(at); o.stop(at + len);
}
export function crack(force = 1) {
  if (!ctx || !out || ctx.currentTime - last < 0.12) return;
  last = ctx.currentTime;
  const n = ctx.sampleRate * 0.25, buf = ctx.createBuffer(1, n, ctx.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (n * 0.07));
  const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
  s.buffer = buf; f.type = "highpass"; f.frequency.value = 1400; g.gain.value = 0.7 * force;
  s.connect(f).connect(g).connect(out); s.start();
  // Pottery rings at frequencies that are not in tune with each other.
  for (let i = 0; i < 9; i++) ping(1100 + Math.random() * 4200, ctx.currentTime + Math.random() * 0.35, 0.12 + Math.random() * 0.4, 0.09 * force);
}
export const plink = () => { if (ctx) { ping(620, ctx.currentTime, 0.5, 0.1); ping(934, ctx.currentTime + 0.03, 0.4, 0.05); } };
export const shimmer = () => { if (ctx) [392, 587, 784, 1175, 1568].forEach((f, i) => ping(f, ctx!.currentTime + i * 0.11, 3.2, 0.09)); };
