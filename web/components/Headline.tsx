/** The headline breaks along one crack and is mended with gold, once, as the page opens. */
const CRACK: [number, number][] = [[49, -6], [46.5, 13], [51, 26], [47.5, 43], [53, 57], [50, 74], [54, 89], [52, 106]];
const side = (x: number) => `polygon(${[[x, -10], ...CRACK, [x, 110]].map(([a, b]) => `${a}% ${b}%`).join(", ")})`;
const line = `M${CRACK.map((p) => p.join(" ")).join("L")}M51 26L55 33L57.5 31M53 57L48.5 64L46 62`;

export default function Headline({ children }: { children: string }) {
  return (
    <h1 className="mend">
      <span className="half left" style={{ clipPath: side(-10) }}>{children}</span>
      <span className="half right" style={{ clipPath: side(110) }} aria-hidden="true">{children}</span>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <path d={line} className="edge" /><path d={line} className="leaf" />
      </svg>
    </h1>
  );
}
