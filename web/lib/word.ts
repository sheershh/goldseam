/** Points spread through the letters of a word, thick in the middle of each stroke like liquid held by its own skin. */
export function wordPoints(lines: string[], font: string, count: number) {
  const W = 1536, size = 300, H = Math.round(size * 1.02 * lines.length + 60);
  const canvas = document.createElement("canvas");
  canvas.width = W; canvas.height = H;
  const c = canvas.getContext("2d", { willReadFrequently: true })!;
  c.font = `400 ${size}px ${font}`; c.letterSpacing = "30px";
  const wide = Math.max(...lines.map((l) => c.measureText(l).width)) + 40, fit = Math.min(1, W / wide);
  c.font = `400 ${size * fit}px ${font}`; c.letterSpacing = `${30 * fit}px`;
  c.textAlign = "center"; c.textBaseline = "middle"; c.lineJoin = "round"; c.lineWidth = 7 * fit; c.fillStyle = c.strokeStyle = "#fff";
  lines.forEach((l, i) => { const y = 30 + size * 1.02 * (i + 0.5); c.fillText(l, W / 2, y); c.strokeText(l, W / 2, y); });
  const data = c.getImageData(0, 0, W, H).data, dist = new Float32Array(W * H);
  const inside: number[] = [];
  // Two sweeps give each pixel its distance from the edge of the stroke.
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const i = y * W + x;
    if (data[i * 4 + 3] > 127) { dist[i] = Math.min(dist[i - 1] + 1, dist[i - W] + 1, dist[i - W - 1] + 1.41, dist[i - W + 1] + 1.41); inside.push(i); }
  }
  for (let y = H - 2; y > 0; y--) for (let x = W - 2; x > 0; x--) {
    const i = y * W + x;
    if (dist[i]) dist[i] = Math.min(dist[i], dist[i + 1] + 1, dist[i + W] + 1, dist[i + W + 1] + 1.41, dist[i + W - 1] + 1.41);
  }
  const out = new Float32Array(count * 4), used = Math.min(1, wide / W) || 1;
  for (let n = 0; n < count; n++) {
    const i = inside[Math.floor(Math.random() * inside.length)], x = (i % W) + Math.random(), y = Math.floor(i / W) + Math.random();
    // One unit is the full width of the word.
    out[n * 4] = (x - W / 2) / (W * used); out[n * 4 + 1] = (H / 2 - y) / (W * used);
    out[n * 4 + 2] = Math.sqrt(dist[i]) * 0.0042 * (Math.random() < 0.75 ? 1 : -1);
  }
  return out;
}
