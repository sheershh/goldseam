import { notFound } from "next/navigation";
import Still from "@/components/Still";
import { loadRun } from "@/lib/data";
import { poseAt, seedOf } from "@/lib/run";

/** Poses one bowl for `npm run bowls`. It exists only on a developer's machine. */
export default async function StillPage({ params }: { params: Promise<{ id: string }> }) {
  if (process.env.NODE_ENV === "production") notFound();
  const run = await loadRun((await params).id).catch(() => notFound());
  return <Still pose={{ ...poseAt(run, run.events.length - 1), read: [], target: null, seed: seedOf(run.id), x: 0, y: -0.02, size: 1.22, lean: 0.4, dusk: 0.35, still: true }} />;
}
