/**
 * Drive every user-facing route and capture screenshots.
 * App must already be running at BASE_URL (default http://127.0.0.1:3000).
 */
import { chromium } from "playwright";
import path from "node:path";
import fs from "node:fs";

const base = process.env.BASE_URL || "http://127.0.0.1:3000";
const outDir = path.resolve("docs/artifacts");
fs.mkdirSync(outDir, { recursive: true });

const pages = [
  { name: "01-login", path: "/login", ready: 'input[type="email"], input[name="email"]' },
  { name: "02-signup", path: "/signup", ready: 'input[type="email"], input[name="email"]' },
  { name: "03-dashboard", path: "/", ready: "main" },
  { name: "04-trade", path: "/trade", ready: "main" },
  { name: "05-journal", path: "/journal", ready: "main" },
  { name: "06-auto", path: "/auto", ready: "main" },
  { name: "07-backtest", path: "/backtest", ready: "main" },
  { name: "08-settings", path: "/settings", ready: "main" },
] as const;

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const page = await context.newPage();
const results: { name: string; ok: boolean; status?: number; error?: string }[] = [];

for (const step of pages) {
  const url = `${base}${step.path}`;
  try {
    const res = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30_000 });
    await page.waitForSelector(step.ready, { timeout: 15_000 });
    await page.waitForTimeout(400);
    const file = path.join(outDir, `${step.name}.png`);
    await page.screenshot({ path: file, fullPage: true });
    results.push({ name: step.name, ok: true, status: res?.status() });
    console.log(`OK ${step.name} → ${file}`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    results.push({ name: step.name, ok: false, error: msg });
    console.error(`FAIL ${step.name}: ${msg}`);
  }
}

await browser.close();
fs.writeFileSync(path.join(outDir, "verify-results.json"), JSON.stringify(results, null, 2));
const failed = results.filter((r) => !r.ok);
if (failed.length) {
  console.error(`Verify failed: ${failed.length}/${results.length}`);
  process.exit(1);
}
console.log(`Verify passed: ${results.length} screenshots`);
