#!/usr/bin/env node
/**
 * Measure cold `next start` time-to-first-byte for /login.
 * Expects a production build already present (.next).
 * Env: PORT (default 3456), BASE_URL optional.
 */
import { spawn } from "node:child_process";
import { performance } from "node:perf_hooks";

const port = process.env.PORT || "3456";
const base = `http://127.0.0.1:${port}`;

const child = spawn("npx", ["next", "start", "-p", port], {
  cwd: new URL("../..", import.meta.url).pathname,
  env: {
    ...process.env,
    PORT: port,
    NEXT_PUBLIC_SUPABASE_URL:
      process.env.NEXT_PUBLIC_SUPABASE_URL || "http://127.0.0.1:54321",
    NEXT_PUBLIC_SUPABASE_ANON_KEY:
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.e2e",
  },
  stdio: ["ignore", "pipe", "pipe"],
});

let ready = false;
const bootStart = performance.now();

function shutdown(code = 0) {
  child.kill("SIGTERM");
  setTimeout(() => process.exit(code), 200);
}

child.stdout.on("data", (d) => {
  const s = d.toString();
  if (!ready && /Ready|started server/i.test(s)) {
    ready = true;
    const bootMs = performance.now() - bootStart;
    const t0 = performance.now();
    fetch(`${base}/login`)
      .then(async (res) => {
        const html = await res.text();
        const ttfb = performance.now() - t0;
        console.log(
          JSON.stringify({
            name: "app_startup_first_html",
            bootMs: Number(bootMs.toFixed(1)),
            firstHtmlMs: Number(ttfb.toFixed(1)),
            status: res.status,
            htmlBytes: html.length,
          })
        );
        shutdown(0);
      })
      .catch((err) => {
        console.error(err);
        shutdown(1);
      });
  }
});

child.stderr.on("data", (d) => process.stderr.write(d));

setTimeout(() => {
  console.error("timeout waiting for next start");
  shutdown(1);
}, 60_000);
