import { after, NextResponse, type NextRequest } from "next/server";
import { explain, refusal } from "@/lib/fair";
import { readIssue, Refused } from "@/lib/github";
import { launch } from "@/lib/launch";
import { parseIssue } from "@/lib/link";
import { addRun, findRun, lastDay, same, visitorOf } from "@/lib/store";

export const maxDuration = 60;
const no = (error: string, status: number, closed = false) => NextResponse.json({ error, closed }, { status });

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const link = typeof body?.url === "string" && body.url.length < 400 ? parseIssue(body.url) : null;
  if (!link) return no("That is not an issue link. It should look like github.com/owner/repo/issues/123.", 400);
  try {
    const known = await findRun(link.repo, link.number);
    if (known) return NextResponse.json({ id: known });
    if (process.env.LIVE_RUNS === "off") return no("Live repairs are switched off for now.", 503, true);
    const key = process.env.OWNER_KEY, given = req.headers.get("x-owner-key") ?? "";
    const owner = Boolean(key && same(given, key));
    // Vercel sets this header itself, so a visitor cannot choose it.
    const visitor = visitorOf(req.headers.get("x-real-ip") ?? "unknown");
    const why = refusal(await lastDay(), visitor, owner, Date.now());
    if (why) return no(explain(why, Date.now()), 429, true);
    const issue = await readIssue(link.repo, link.number);
    const renamed = issue.repo.toLowerCase() !== link.repo.toLowerCase() && (await findRun(issue.repo, issue.number));
    if (renamed) return NextResponse.json({ id: renamed });
    const id = await addRun(issue, visitor);
    if (!id) return no(explain({ reason: "busy", opens: null }, Date.now()), 429, true);
    after(() => launch(id, issue));
    return NextResponse.json({ id });
  } catch (e) {
    if (e instanceof Refused) return no(e.message, 422);
    console.error(e);
    return no("Something went wrong on our side. Try again in a minute.", 500);
  }
}
