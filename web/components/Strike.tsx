"use client";
import { setAct, useAct } from "@/lib/stage";

const SAY = {
  whole: ["Break the bowl", "Or strike it yourself, anywhere on the glaze."],
  broken: ["Mend it", "Every shard carries real source code from the project below."],
  mended: ["Break it again", "Gold only runs once every piece has met."],
} as const;

/** The same thing a click on the bowl does, for people who use a keyboard or have no 3D. */
export default function Strike() {
  const act = useAct(), [label, note] = SAY[act];
  return (
    <div className="strike">
      <button type="button" onClick={() => setAct(act === "broken" ? "mended" : "broken")}>{label}</button>
      <p role="status">{note}</p>
    </div>
  );
}
