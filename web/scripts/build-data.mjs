// Turns recorded runs into the files the site reads. Every number on the site comes from here.
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "../..");
const out = path.resolve(import.meta.dirname, "../public/runs");
const model = process.env.GOLDSEAM_SITE_MODEL ?? "gpt-oss-20b";
const src = path.join(root, "runs", model);
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

const cases = fs.readdirSync(path.join(root, "bench/cases")).map((f) => JSON.parse(fs.readFileSync(path.join(root, "bench/cases", f), "utf8")));
const runs = [];
// What the first attempt would have scored with nobody checking it.
const alone = { claimed: 0, solved: 0 };
for (const c of cases) {
  const file = path.join(src, `${c.id}.json`);
  if (!fs.existsSync(file)) { console.warn(`no run yet for ${c.id}`); continue; }
  const r = JSON.parse(fs.readFileSync(file, "utf8"));
  const o = r.outcome;
  const summary = {
    id: c.id, repo: c.repo, number: c.issue, title: c.title, url: c.url, verdict: o.verdict, judge: r.judge,
    steps: o.steps, seconds: o.seconds, attempts: o.attempts.length, merged: c.merged, model: r.model,
  };
  runs.push(summary);
  const first = o.attempts[0];
  if (first?.verdict === "verified") { alone.claimed++; if (first.judge?.solved) alone.solved++; }
  fs.writeFileSync(path.join(out, `${c.id}.json`), JSON.stringify({
    ...summary, body: c.body, reason: o.reason, patch: o.patch, test: o.test, summary: o.summary, baseline: o.baseline_passed,
    winner: o.winner, tokens: o.tokens_in + o.tokens_out, maintainerDiff: c.maintainer_diff, fixPr: c.fix_pr, events: r.events,
  }));
}
const solved = runs.filter((r) => r.verdict === "verified" && r.judge?.solved);
const claimed = runs.filter((r) => r.verdict === "verified");
// The front page tells one real run. Prefer a solved one that shows the full arc in few steps.
// It has to be one of the blind cases, with a summary short enough to read there.
const tidy = (id) => { const { summary } = JSON.parse(fs.readFileSync(path.join(out, `${id}.json`), "utf8")); return summary.length < 620 && !summary.includes("```"); };
const featured = solved.filter((r) => r.id !== "python-dotenv-699" && tidy(r.id)).sort((a, b) => a.steps - b.steps)[0]?.id ?? runs[0]?.id ?? null;
const index = {
  model, total: cases.length, ran: runs.length, claimed: claimed.length, solved: solved.length, alone,
  proven: runs.filter((r) => ["verified", "unconfirmed", "reproduced"].includes(r.verdict)).length, featured,
  runs: runs.sort((a, b) => Number(b.judge?.solved ?? 0) - Number(a.judge?.solved ?? 0) || a.id.localeCompare(b.id)),
};
fs.writeFileSync(path.join(out, "index.json"), JSON.stringify(index, null, 1));
console.log(`${index.ran}/${index.total} runs, ${index.solved} solved, ${index.claimed} claimed, featured ${index.featured}`);
