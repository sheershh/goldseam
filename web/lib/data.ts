import fs from "node:fs/promises";
import path from "node:path";
import type { Run, Summary } from "./run";

export type Index = { model: string; total: number; ran: number; claimed: number; solved: number; proven: number; alone: { claimed: number; solved: number }; featured: string | null; runs: Summary[] };
const dir = path.join(process.cwd(), "public/runs");
export const loadIndex = async (): Promise<Index> => JSON.parse(await fs.readFile(path.join(dir, "index.json"), "utf8"));
export const loadRun = async (id: string): Promise<Run> => JSON.parse(await fs.readFile(path.join(dir, `${path.basename(id)}.json`), "utf8"));
