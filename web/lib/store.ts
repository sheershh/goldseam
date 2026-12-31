import "server-only";
import { neon } from "@neondatabase/serverless";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { DAY, LONGEST, type Past } from "./fair";
import type { Issue } from "./github";

const db = () => neon(process.env.DATABASE_URL!);
let ready: Promise<unknown> | undefined;

/** Makes the tables on first use. Text, not jsonb: a stranger's test output may hold characters jsonb refuses. */
function tables() {
  ready ??= (async () => {
    const sql = db();
    await sql.transaction([
      sql`select pg_advisory_xact_lock(7311)`,
      sql`create table if not exists runs (
        id text primary key, repo text not null, number int not null, issue text not null, visitor text not null,
        status text not null check (status in ('running', 'done', 'failed')), problem text, result text, sandbox text,
        started timestamptz not null default now(), ended timestamptz)`,
      sql`create table if not exists events (run text not null references runs(id) on delete cascade, n int not null, data text not null, primary key (run, n))`,
      // The database itself refuses a second run while one is going.
      sql`create unique index if not exists one_at_a_time on runs ((true)) where status = 'running'`,
      // For a check of somebody's fix: the pull request, and the commit it was at.
      sql`alter table runs add column if not exists pull int, add column if not exists head text`,
      sql`create index if not exists runs_by_issue on runs (lower(repo), number)`,
      sql`create index if not exists runs_by_start on runs (started)`,
    ]);
  })().catch((e) => { ready = undefined; throw e; });
  return ready;
}

const sign = (text: string) => createHmac("sha256", process.env.RUN_SECRET!).update(text).digest("base64url");
export const tokenFor = (id: string) => sign(`run:${id}`);
/** The address itself is never stored. */
export const visitorOf = (ip: string) => sign(`visitor:${ip}`).slice(0, 22);
export function same(a: string, b: string) {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

const closeLost = (sql: ReturnType<typeof db>) =>
  sql`update runs set status = 'failed', problem = 'lost', ended = now() where status = 'running' and started < now() - make_interval(secs => ${LONGEST / 1000})`;

/** A finished or running repair of the same issue, so nobody pays for it twice. */
export async function findRun(repo: string, number: number): Promise<string | null> {
  await tables();
  const sql = db();
  await closeLost(sql);
  const rows = await sql`select id from runs where lower(repo) = lower(${repo}) and number = ${number} and pull is null and status <> 'failed' order by started desc limit 1`;
  return rows[0]?.id ?? null;
}

/** A check of the same pull request, at the same commit when one is given. */
export async function findCheck(repo: string, pull: number, head: string | null = null): Promise<string | null> {
  await tables();
  const rows = await db()`select id from runs where lower(repo) = lower(${repo}) and pull = ${pull} and (${head}::text is null or head = ${head}) and status <> 'failed' order by started desc limit 1`;
  return rows[0]?.id ?? null;
}

export async function lastDay(): Promise<Past[]> {
  await tables();
  const rows = await db()`select extract(epoch from started) * 1000 as started, visitor, status, problem from runs where started > now() - make_interval(secs => ${DAY / 1000})`;
  return rows.map((r) => ({ started: Number(r.started), visitor: r.visitor, status: r.status, problem: r.problem }));
}

/** Null when somebody else's run started a moment earlier. */
export async function addRun(issue: Issue, visitor: string): Promise<string | null> {
  const id = randomBytes(9).toString("base64url");
  const rows = await db()`insert into runs (id, repo, number, issue, visitor, status, pull, head) values (${id}, ${issue.repo}, ${issue.number}, ${JSON.stringify(issue)}, ${visitor}, 'running', ${issue.pull?.number ?? null}, ${issue.pull?.head ?? null}) on conflict do nothing returning id`;
  return rows[0]?.id ?? null;
}

export async function setSandbox(id: string, name: string) { await db()`update runs set sandbox = ${name} where id = ${id}`; }

export async function addEvents(id: string, from: number, events: unknown[]) {
  const n = events.map((_, i) => from + i), data = events.map((e) => JSON.stringify(e));
  await db()`insert into events (run, n, data) select ${id}, t.n, t.data from unnest(${n}::int[], ${data}::text[]) as t(n, data)
    where exists (select 1 from runs where id = ${id} and status = 'running') on conflict do nothing`;
}

/** Closes a run once. Returns its sandbox so that it can be stopped. */
export async function endRun(id: string, end: { run?: unknown; problem?: string }): Promise<string | null> {
  const rows = await db()`update runs set status = ${end.run ? "done" : "failed"}, problem = ${end.run ? null : (end.problem ?? "error")},
    result = ${end.run ? JSON.stringify(end.run) : null}, ended = now() where id = ${id} and status = 'running' returning sandbox`;
  return rows[0]?.sandbox ?? null;
}

export async function readRun(id: string, after: number) {
  await tables();
  const sql = db();
  await closeLost(sql);
  const [runs, events] = await sql.transaction([
    sql`select issue, status, problem, result, extract(epoch from started) * 1000 as started, extract(epoch from coalesce(ended, now())) * 1000 as until from runs where id = ${id}`,
    sql`select n, data from events where run = ${id} and n > ${after} order by n limit 200`,
  ]);
  if (!runs[0]) return null;
  const r = runs[0];
  return {
    issue: JSON.parse(r.issue), status: r.status as "running" | "done" | "failed", problem: r.problem as string | null,
    result: r.result ? JSON.parse(r.result) : null, seconds: (Number(r.until) - Number(r.started)) / 1000,
    // Events are read in one unbroken row; a gap means a batch is still on its way.
    events: events.filter((e, i) => e.n === after + 1 + i).map((e) => JSON.parse(e.data)), more: events.length === 200,
  };
}
