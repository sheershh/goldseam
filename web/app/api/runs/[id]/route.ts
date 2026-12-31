import { NextResponse, type NextRequest } from "next/server";
import { readRun } from "@/lib/store";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const after = Number(req.nextUrl.searchParams.get("after") ?? -1);
  const run = Number.isInteger(after) && after >= -1 && after < 1e6 ? await readRun((await params).id, after) : null;
  if (!run) return NextResponse.json({ error: "There is no run at this address." }, { status: 404 });
  // Many people watching one run ask the database once every two seconds between them.
  return NextResponse.json(run, { headers: { "cache-control": "public, max-age=0, s-maxage=2" } });
}
