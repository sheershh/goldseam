// Photographs the final state of every recorded run for the shelf.
// Needs `npm run dev` running and Google Chrome installed: PLAYWRIGHT=<folder holding playwright-core> npm run bowls
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import sharp from "sharp";

const { chromium } = createRequire(path.join(process.env.PLAYWRIGHT ?? import.meta.dirname, "x.js"))("playwright-core");
const web = path.resolve(import.meta.dirname, "..");
const out = path.join(web, "public/bowls");
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
const { runs } = JSON.parse(fs.readFileSync(path.join(web, "public/runs/index.json"), "utf8"));
const browser = await chromium.launch({ channel: "chrome", args: ["--use-angle=metal", "--ignore-gpu-blocklist"] });
const context = await browser.newContext({ viewport: { width: 720, height: 600 } });
const shoot = async (id) => {
  const page = await context.newPage();
  await page.goto(`${process.env.SITE ?? "http://localhost:3300"}/still/${id}`);
  await page.addStyleTag({ content: "nextjs-portal { display: none }" });
  await page.waitForSelector("canvas");
  await page.waitForTimeout(1500);
  const png = await page.screenshot({ omitBackground: true });
  await sharp(png).webp({ quality: 86 }).toFile(path.join(out, `${id}.webp`));
  await page.close();
};
for (let i = 0; i < runs.length; i += 3) await Promise.all(runs.slice(i, i + 3).map((r) => shoot(r.id)));
await browser.close();
console.log(`${runs.length} bowls`);
