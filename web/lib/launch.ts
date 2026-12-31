import "server-only";
import { getVercelOidcToken } from "@vercel/oidc";
import { Sandbox } from "@vercel/sandbox";
import type { Issue } from "./github";
import { endRun, setSandbox, tokenFor } from "./store";

const SITE = "https://goldseam.vercel.app";

/** Fetches Goldseam itself and starts it. If that fails, the site is told, so the visitor is not left waiting. */
const START = `
cd /tmp && mkdir gs && curl -sSfL --retry 3 "https://codeload.github.com/sheershh/goldseam/tar.gz/$GOLDSEAM_REF" | tar xz --strip-components=1 -C gs &&
cd gs && uv sync --locked --no-dev -q && timeout -k 60 2400 .venv/bin/python -m goldseam.live ||
curl -sS -m 20 -H "authorization: Bearer $RUN_TOKEN" -H "content-type: application/json" -d '{"end":{"problem":"error"}}' "$RUN_URL"
`;

export async function launch(id: string, { pull, ...issue }: Issue, patch?: string) {
  try {
    // This sandbox holds the keys and only ever runs our own code. The project's code runs in a second one that it opens.
    const box = await Sandbox.create({ persistent: false, timeout: 44 * 60_000, resources: { vcpus: 1 } });
    await setSandbox(id, box.name);
    await box.runCommand({
      cmd: "bash", args: ["-c", `(${START}) > /tmp/log 2>&1`], detached: true,
      env: {
        RUN_URL: `${SITE}/api/runs/${id}/events`, RUN_TOKEN: tokenFor(id), RUN_ISSUE: JSON.stringify(issue), ...(pull && patch && { RUN_PATCH: patch }),
        GOLDSEAM_REF: process.env.GOLDSEAM_REF ?? "main", GROQ_API_KEY: process.env.GROQ_API_KEY!, VERCEL_OIDC_TOKEN: await getVercelOidcToken(),
      },
    });
  } catch (e) {
    console.error("launch failed", e);
    await stop(await endRun(id, { problem: "error" }));
  }
}

export async function stop(name: string | null) {
  if (!name) return;
  try { await (await Sandbox.get({ name, resume: false })).stop(); } catch (e) { console.error("stop failed", e); }
}
