import { after, NextResponse, type NextRequest } from "next/server";
import { explain, refusal } from "@/lib/fair";
import { readIssue, readPull, Refused } from "@/lib/github";
import { launch } from "@/lib/launch";
import { parseIssue, parsePull } from "@/lib/link";
import { addRun, findCheck, findRun, lastDay, same, visitorOf } from "@/lib/store";

export const maxDuration = 60;
const no = (error: string, status: number, closed = false) => NextResponse.json({ error, closed }, { status });

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const url = typeof body?.url === "string" && body.url.length < 400 ? body.url : "";
  const pull = parsePull(url), link = pull ?? parseIssue(url);
  if (!link) return no("That is not an issue or pull request link. It should look like github.com/owner/repo/issues/123.", 400);
  try {
    const known = pull ? null : await findRun(link.repo, link.number);
    if (known) return NextResponse.json({ id: known });
    if (process.env.LIVE_RUNS === "off") return no("Live repairs are switched off for now.", 503, true);
    const key = process.env.OWNER_KEY, given = req.headers.get("x-owner-key") ?? "";
    const owner = Boolean(key && same(given, key));
    // Vercel sets this header itself, so a visitor cannot choose it.
    const visitor = visitorOf(req.headers.get("x-real-ip") ?? "unknown");
    const why = refusal(await lastDay(), visitor, owner, Date.now());
    if (why) {
      const old = pull && (await findCheck(pull.repo, pull.number));
      return old ? NextResponse.json({ id: old }) : no(explain(why, Date.now()), 429, true);
    }
    const { issue, patch } = pull ? await readPull(pull.repo, pull.number) : { issue: await readIssue(link.repo, link.number), patch: undefined };
    const done = issue.pull ? await findCheck(issue.repo, issue.pull.number, issue.pull.head)
      : issue.repo.toLowerCase() !== link.repo.toLowerCase() && (await findRun(issue.repo, issue.number));
    if (done) return NextResponse.json({ id: done });
    const id = await addRun(issue, visitor);
    if (!id) return no(explain({ reason: "busy", opens: null }, Date.now()), 429, true);
    after(() => launch(id, issue, patch));
    return NextResponse.json({ id });
  } catch (e) {
    if (e instanceof Refused) return no(e.message, 422);
    console.error(e);
    return no("Something went wrong on our side. Try again in a minute.", 500);
  }
}
