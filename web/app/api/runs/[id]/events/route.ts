import { after, NextResponse, type NextRequest } from "next/server";
import { stop } from "@/lib/launch";
import { addEvents, endRun, same, tokenFor } from "@/lib/store";

export const maxDuration = 60;

/** Only the sandbox working on this run knows its token. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!same(req.headers.get("authorization") ?? "", `Bearer ${tokenFor(id)}`)) return NextResponse.json({}, { status: 401 });
  const body = await req.json().catch(() => null);
  if (Array.isArray(body?.events) && Number.isInteger(body.from) && body.from >= 0) await addEvents(id, body.from, body.events);
  else if (body?.end) { const box = await endRun(id, body.end); after(() => stop(box)); }
  else return NextResponse.json({}, { status: 400 });
  return NextResponse.json({});
}
