import Link from "next/link";
import { Code, Diff } from "@/components/Code";
import IssueForm from "@/components/IssueForm";
import Prose from "@/components/Prose";
import Shelf from "@/components/Shelf";
import Story from "@/components/Story";
import { loadIndex, loadRun } from "@/lib/data";
import { clock, poseAt, seedOf, winningSpan } from "@/lib/run";

export default async function Home() {
  const index = await loadIndex();
  if (!index.featured) return <p className="wrap">No runs have been recorded yet.</p>;
  const run = await loadRun(index.featured);
  const [from, to] = winningSpan(run);
  const during = (i: number) => i >= from && i <= to;
  const read = run.events.findIndex((e, i) => during(i) && e.kind === "tool" && e.tool === "read_file");
  const proof = run.events.findIndex((e, i) => during(i) && e.kind === "gate" && e.gate === "reproduction" && Boolean(e.ok));
  const edit = run.events.findLastIndex((e, i) => during(i) && e.kind === "edit");
  const files = run.events.find((e) => e.kind === "files")?.files ?? [];
  const reads = run.events.filter((e, i) => during(i) && e.kind === "tool" && ["read_file", "search"].includes(e.tool ?? "")).length;
  const poses = [
    { spread: 0.85, x: 0.265, size: 0.95 },
    { ...poseAt(run, read), x: 0.24 },
    { ...poseAt(run, proof), x: 0.23 },
    { ...poseAt(run, edit), x: 0.22 },
    { ...poseAt(run, run.events.length - 1), x: 0.2 },
    { spread: 0, flow: 1, y: 1.5, blob: false },
  ];
  return (
    <Story seed={seedOf(run.id)} poses={poses}>
      <section className="hero" data-scene>
        <h1>Bug fixes that come with proof</h1>
        <p className="lead">Goldseam reads a GitHub issue, writes a test that shows the bug, and repairs the code. Plain checks, not the model, decide whether the repair holds.</p>
        <IssueForm runs={index.runs.map(({ id, repo, number }) => ({ id, repo, number }))} live={Boolean(process.env.GOLDSEAM_API)} />
        <p className="try">Try a recorded one: <Link href={`/runs/${run.id}`}>{run.repo} #{run.number}</Link></p>
      </section>

      <section className="beat" data-scene>
        <h2>It reads until it finds the place</h2>
        <p>Each shard is a source file in <a href={run.url}>{run.repo}</a>. The gold moves to whichever one the agent has open. Here it took {reads} {reads === 1 ? "look" : "looks"} across {files.length} files.</p>
        <figure><figcaption>The issue: {run.title}</figcaption><Code text={run.body} max={14} /></figure>
      </section>

      <section className="beat" data-scene>
        <h2>It proves the bug first</h2>
        <p>No code can be changed until there is a test that fails on the original, twice, because of the bug and not because the test is broken.</p>
        <figure><figcaption>The test it wrote</figcaption><Code text={run.test} max={26} /></figure>
      </section>

      <section className="beat" data-scene>
        <h2>It changes as little as it can</h2>
        <Prose text={run.summary} />
        <figure><figcaption>The repair</figcaption><Diff text={run.patch} /></figure>
      </section>

      <section className="beat" data-scene>
        <h2>Gold runs only if the repair holds</h2>
        <p>The new test has to pass, and so does every one of the {run.baseline.toLocaleString("en")} tests that passed before. Then the agent starts over from nothing, and the repair must also pass the test that a separate attempt wrote.</p>
        <p>This run took {run.attempts} attempts and {clock(run.seconds)}. <Link href={`/runs/${run.id}`}>Watch all of it</Link></p>
      </section>

      <section className="shelf" id="runs" data-scene>
        <div className="shelf-head">
          <h2>{index.solved} of {index.total} real bugs mended</h2>
          <p>
            Every one is a real issue from a public Python project, picked before the agent had seen any of them. The model is {index.model}, which is open and ran
            on a free machine without a graphics card. It proved {index.proven} of the {index.total} bugs. It claimed {index.claimed} repairs, and {index.solved} of
            those also passed the maintainers&apos; hidden tests. A single attempt would have mended {index.alone.solved}. The ones it could not mend are still broken.
            {index.ran < index.total && ` ${index.total - index.ran} runs were cut off by a time limit in the benchmark itself, not by the agent. They count as not mended here and are being run again.`}
          </p>
        </div>
        <Shelf runs={index.runs} />
      </section>

      <section className="limits" id="limits">
        <h2>What it cannot do</h2>
        <div className="limits-body">
          <p><strong>A passing check is strong evidence, not certainty.</strong> A test can capture only part of an issue. That is why each run is also marked against tests the agent never saw, and why the misses are on the shelf.</p>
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
