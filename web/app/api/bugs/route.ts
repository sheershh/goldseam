import { NextResponse } from "next/server";
import { findRun } from "@/lib/store";
import { readBugs } from "@/lib/bugs";

const LIST = "https://raw.githubusercontent.com/sheershh/goldseam/bugs/bugs.json";
export const maxDuration = 20;

/** Open bugs picked once a day by .github/workflows/bugs.yml. Those already repaired here are left out. */
export async function GET() {
  try {
    const res = await fetch(LIST, { cache: "no-store", signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(`the list answered ${res.status}`);
    const bugs = readBugs(await res.json());
    const done = await Promise.all(bugs.map((b) => findRun(b.repo, b.number)));
    return NextResponse.json({ bugs: bugs.filter((_, i) => !done[i]) }, { headers: { "cache-control": "public, max-age=0, s-maxage=600" } });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ bugs: [] }, { status: 503 });
  }
}
