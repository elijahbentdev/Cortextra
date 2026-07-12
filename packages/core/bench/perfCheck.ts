// R-07.14 / G7: measure the hard perf budgets against the synthetic 35k vault.
// Usage: bun run packages/core/bench/perfCheck.ts [--files 35000] [--out <dir>]
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { synth } from "./synth";
import { Vault } from "../vault/vault";
import { recall } from "../engine/recall";
import { words } from "../engine/words";
import { score } from "../engine/score";

const arg = (name: string, dflt: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : dflt;
};

const N = parseInt(arg("files", "35000"), 10);
const OUT = arg("out", join(process.cwd(), "fixtures", "synth"));
const HOME = join(tmpdir(), `cortextra-perf-home-${N}`);

type Row = { name: string; measured: number; budget: number; unit: string; pass: boolean };
const rows: Row[] = [];
const check = (name: string, measured: number, budget: number, unit = "ms") =>
  rows.push({ name, measured, budget, unit, pass: measured <= budget });

// 1. synth generation (< 60 s at 35k, R-07.2)
if (!existsSync(join(OUT, "_brain", "config.json"))) {
  const t0 = performance.now();
  await synth(OUT, N, 7);
  check("synth generation", (performance.now() - t0) / 1000, 60, "s");
} else {
  console.error(`reusing existing synth vault at ${OUT}`);
}

// 2. cold full scan (< 10 s, R-03.5)
rmSync(HOME, { recursive: true, force: true });
let t0 = performance.now();
let v = await Vault.open(OUT, { home: HOME });
check("cold full scan", (performance.now() - t0) / 1000, 10, "s");
v.close();

// 3. warm start (< 2 s, R-03.5)
t0 = performance.now();
v = await Vault.open(OUT, { home: HOME });
check("warm start", (performance.now() - t0) / 1000, 2, "s");

// 4. scoring alone (< 2 ms, R-01.8)
const kws = words("which tts voice do we use", v.cfg.engine);
score(kws, v.index, v.cfg.engine.weights);          // warm the JIT
t0 = performance.now();
for (let i = 0; i < 50; i++) score(kws, v.index, v.cfg.engine.weights);
check("scoring (mean of 50)", (performance.now() - t0) / 50, 2, "ms");

// 5. warm recall p95 (< 10 ms, R-01.2 / A-01.6), engine steps only (single file
//    read excluded by budget wording, included here anyway: stricter)
const QUESTIONS = ["which tts voice do we use", "what are the 3 phases of the content pipeline framework",
  "pipeline render invoice", "voice hook launch", "shader vault index"];
const times: number[] = [];
for (let i = 0; i < 200; i++) {
  const q = QUESTIONS[i % QUESTIONS.length];
  const r = await recall(v, q);
  times.push(r.bill.elapsedMs);
}
times.sort((a, b) => a - b);
check("warm recall p95 (incl. file read)", times[Math.floor(times.length * 0.95)], 10, "ms");

// 6. incremental single-file update (< 20 ms, R-03.5)
const somePath = v.index.all.find(f => f.ext === "md" && !f.isBrainFile)!.relPath;
await v.rescanFile(somePath);                        // warm
t0 = performance.now();
for (let i = 0; i < 10; i++) await v.rescanFile(somePath);
check("incremental single-file update", (performance.now() - t0) / 10, 20, "ms");

// 7. graph payload serialize (< 150 ms, R-04.4) and gzip transfer size (< 4 MB)
const { buildGraph } = await import("../vault/graph");
const { encodeGraph } = await import("../../server/src/graphbin");
const { gzipSync } = await import("bun");
buildGraph(v);                                       // warm
t0 = performance.now();
const g = buildGraph(v);
const bin = encodeGraph(g);
check("graph build+encode", performance.now() - t0, 150, "ms");
check("graph.bin gzipped", gzipSync(bin).byteLength / 1024 / 1024, 4, "MB");

v.close();

const w = (s: string | number, n: number) => String(s).padStart(n);
console.log(`\nperf budgets — synthetic vault, ${N} files (PRD budgets in parentheses)`);
console.log("─".repeat(72));
let failed = false;
for (const r of rows) {
  const line = `${r.pass ? " OK " : "FAIL"}  ${r.name.padEnd(36)} ${w(r.measured.toFixed(2), 10)} ${r.unit}  (≤ ${r.budget} ${r.unit})`;
  console.log(line);
  if (!r.pass) failed = true;
}
console.log("─".repeat(72));
process.exit(failed ? 1 : 0);
