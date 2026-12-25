import IssueForm from "@/components/IssueForm";
import Replay from "@/components/Replay";
import Shelf from "@/components/Shelf";
import Story from "@/components/Story";
import Strike from "@/components/Strike";
import { loadIndex, loadRun } from "@/lib/data";
import { momentsOf } from "@/lib/moments";
import { poseAt, seedOf } from "@/lib/run";

export default async function Home() {
  const index = await loadIndex();
  if (!index.featured) return <p className="wrap">No runs have been recorded yet.</p>;
  const run = await loadRun(index.featured);
  const moments = momentsOf(run);
  const poses = moments.map(({ i, tone }, n) => {
    const p = poseAt(run, i), kind = run.events[i].kind;
    // Move in on the shard being read. Everything else is about the whole bowl.
    if (kind === "tool") return { ...p, face: p.target ?? null, focus: 0.8, x: 0.31, y: 0.05, size: 1.4 };
    const end = n === moments.length - 1;
    return { ...p, face: end ? ("blow" as const) : (p.bug ?? null), x: 0.23, y: 0.04, size: tone === "bad" ? 1.05 : 1.1, lean: 0.3 };
  });
  // The first bowl in the walk is the one already on screen, so the others start from the second run.
  const exhibits = await Promise.all(index.runs.slice(1).map(async ({ id }) => {
    const r = await loadRun(id), p = poseAt(r, r.events.length - 1);
    return { seed: seedOf(id), spread: p.spread ?? 0, flow: p.flow ?? 0, bug: p.bug ?? null };
  }));
  return (
    <Story seed={seedOf(run.id)} poses={poses} etch={run.etch} exhibits={exhibits}>
      <section className="hero" data-scene="hero">
        <h1>Bug fixes that come with proof</h1>
        <p className="lead">Goldseam reads a GitHub issue, writes a test that shows the bug, and repairs the code. Plain checks, not the model, decide whether the repair holds.</p>
        <Strike />
        <p className="try"><a href="#replay">Watch it repair a real bug</a></p>
      </section>

      <Replay moments={moments} total={run.seconds} name={`${run.repo.split("/")[1]} #${run.number}`} />

      <Shelf runs={index.runs} title={`${index.solved} of ${index.total} real bugs mended`} />

      <section className="limits" id="limits">
        <div className="own">
          <h2>Try it on your own bug</h2>
          <IssueForm runs={index.runs.map(({ id, repo, number }) => ({ id, repo, number }))} live={Boolean(process.env.GOLDSEAM_API)} />
        </div>
        <h2>How it was marked</h2>
        <p className="marked">
          Every bug here is a real issue from a public Python project, picked before the agent had seen any of them. The model is {index.model}, which is open and ran
          on a free machine without a graphics card. It proved {index.proven} of the {index.total} bugs. It claimed {index.claimed} repairs, and {index.solved} of
          those also passed the maintainers&apos; hidden tests. A single attempt would have mended {index.alone.solved}. The ones it could not mend are still broken.
        </p>
        <p className="marked">
          Three runs were made twice: tomlkit #727, soupsieve #314 and werkzeug #3356. The benchmark&apos;s own two-hour limit had cut the first ones off before they
          finished, so nothing was known about how they would end. Only that limit was changed. One of the three was mended, and it is the run shown above.
        </p>
        <h2>What it cannot do</h2>
        <div className="limits-body">
          <p><strong>A passing check is strong evidence, not certainty.</strong> A test can capture only part of an issue. That is why each run is also marked against tests the agent never saw, and why the misses stand in the same row as the repairs.</p>
          <p><strong>One case shaped the design.</strong> The cross-checking between attempts was added after watching an early run of python-dotenv #699. That case is still counted, but it is not a blind one.</p>
          <p><strong>Two misses turn on words the issue never gave.</strong> For more-itertools #1358 the hidden test wants one exact error message. For prettytable #474 it wants a dash where the issue asks for an empty cell. Both still count as misses.</p>
          <p><strong>Python only, and small bugs.</strong> The benchmark is made of fixes that touched one source file. Large features and design changes are out of reach.</p>
          <p><strong>It never writes to GitHub.</strong> It gives you a patch and the test that proves it. Opening a pull request is left to a person.</p>
          <p><strong>Issue text is not trusted.</strong> Repository code runs in a throwaway sandbox with no secrets, and its network is cut before anything in the repository&apos;s tests is run.</p>
        </div>
      </section>
    </Story>
  );
}
