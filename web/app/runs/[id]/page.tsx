import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Diff } from "@/components/Code";
import Player from "@/components/Player";
import { loadIndex, loadRun } from "@/lib/data";
import { clock, conclusion } from "@/lib/run";

export const dynamicParams = false;
export const generateStaticParams = async () => (await loadIndex()).runs.map(({ id }) => ({ id }));
type Props = { params: Promise<{ id: string }> };
const get = async (p: Props) => loadRun((await p.params).id).catch(() => notFound());
export async function generateMetadata(p: Props): Promise<Metadata> {
  const r = await get(p);
  return { title: `${r.repo} #${r.number}`, description: r.title };
}

export default async function RunPage(p: Props) {
  const run = await get(p);
  const c = conclusion(run);
  return (
    <>
      <div className="run-head">
        <h1>{run.title}</h1>
        <p><a href={run.url}>{run.repo} #{run.number}</a></p>
      </div>
      <Player run={run} />
      <section className="after">
        <div>
          <h2>{c.label}</h2>
          <p>{run.reason}</p>
          {run.judge && run.patch && (
            <p>
              The maintainers&apos; own tests, hidden from the agent: {run.judge.passed} of {run.judge.needed} new ones pass
              {run.judge.broke ? `, and ${run.judge.broke} older ones break` : ", and nothing older breaks"}.
            </p>
          )}
          <dl>
            <div><dt>Attempts</dt><dd>{run.attempts}</dd></div>
            <div><dt>Steps</dt><dd>{run.steps}</dd></div>
            <div><dt>Time</dt><dd>{clock(run.seconds)}</dd></div>
            <div><dt>Tests guarding the repair</dt><dd>{run.baseline.toLocaleString("en")}</dd></div>
            <div><dt>Model</dt><dd>{run.model}</dd></div>
          </dl>
        </div>
        {run.patch && <figure><figcaption>The agent&apos;s repair</figcaption><Diff text={run.patch} /></figure>}
        {run.maintainerDiff && <figure><figcaption>What the maintainers did{run.fixPr && <> in <a href={`https://github.com/${run.repo}/pull/${run.fixPr}`}>#{run.fixPr}</a></>}</figcaption><Diff text={run.maintainerDiff} /></figure>}
      </section>
    </>
  );
}
