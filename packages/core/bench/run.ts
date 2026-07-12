import os from "node:os";
import { recall } from "../engine/recall";
import { writeFileAtomic } from "../memory/atomic";
import type { Vault } from "../vault/vault";

export class BenchError extends Error {}

export type Question = { id: string; q: string; expect: string[]; verify?: "manual" };
export type QuestionSet = {
  version: number;
  passBar: { tokensSavedPct: number; timeSavedPct: number; requireAllCorrect: boolean };
  questions: Question[];
};

export type Side = { tokens: number; ms: number; correct: boolean | "manual";
                     turns: number | null; costUsd: number; answer: string };
export type BenchTest = { id: string; q: string; a: Side; b: Side;
                          deltaTokensPct: number; deltaMsPct: number };

export type ModelRunLite = { answer: string; tokens: number; usage: Record<string, number>;
                             costUsd: number; wallMs: number; numTurns: number | null };
export type ClaudeRunner = (prompt: string,
  opts: { cwd?: string; model?: string; extraArgs?: string[] }) => Promise<ModelRunLite>;

const verify = (answer: string, expect: string[]) =>
  expect.every(e => answer.toLowerCase().includes(e.toLowerCase()));
const savedPct = (a: number, b: number) => (a <= 0 ? 0 : ((a - b) / a) * 100);

export type BenchRun = {
  at: string; machine: string; model: string;
  passBar: QuestionSet["passBar"]; tests: BenchTest[];
  agg: { tokensA: number; tokensB: number; msA: number; msB: number;
         tokensSavedPct: number; timeSavedPct: number;
         correctB: number; pendingManual: number; total: number };
  verdict: "PASS" | "FAIL" | "PENDING";
  rawUsage: Array<{ id: string; a: Record<string, number>; b: Record<string, number> }>;
};

export async function bench(vault: Vault, qs: QuestionSet,
    opts: { model?: string; runner?: ClaudeRunner; arm?: "both" | "baseline" | "brain" } = {}): Promise<BenchRun> {
  // One adapter for both arms (R-04.3); injectable for the hermetic CI loop (PRD-07 §7).
  // Relative import (not the @cortextra/cli package name) so `bun build --compile`
  // can bundle it; core's package.json stays inside the dependency allowlist.
  const runClaude: ClaudeRunner = opts.runner ??
    (await import("../../cli/src/claudeAdapter")).runClaude;
  const arm = opts.arm ?? "both";
  const tests: BenchTest[] = [];
  const rawUsage: BenchRun["rawUsage"] = [];
  for (const t of qs.questions) {
    // Arm A: honest default Claude Code inside the vault (R-07.4). No handicap:
    // CLAUDE.md and project context load exactly as a normal session would.
    const a = arm === "brain"
      ? { answer: "", tokens: 0, usage: {}, costUsd: 0, wallMs: 0, numTurns: null }
      : await runClaude(t.q, {
          cwd: vault.path, model: opts.model,
          extraArgs: ["--allowedTools", "Read,Grep,Glob,LS"],
        });
    // Arm B: deterministic recall, then exactly one model turn (R-07.5).
    const r = await recall(vault, t.q);
    if (r.error || !r.prompt) throw new BenchError(`recall failed on ${t.id}: ${r.error}`);
    const m = arm === "baseline"
      ? { answer: "", tokens: 0, usage: {}, costUsd: 0, wallMs: 0, numTurns: 1 }
      : await runClaude(r.prompt, { model: opts.model }); // neutral temp cwd by default

    const check = (ans: string) => (t.verify === "manual" ? "manual" as const : verify(ans, t.expect));
    tests.push({
      id: t.id, q: t.q,
      a: { tokens: a.tokens, ms: a.wallMs, correct: check(a.answer), turns: a.numTurns,
           costUsd: a.costUsd, answer: a.answer },
      b: { tokens: m.tokens, ms: r.bill.elapsedMs + m.wallMs, correct: check(m.answer), turns: 1,
           costUsd: m.costUsd, answer: m.answer },
      deltaTokensPct: savedPct(a.tokens, m.tokens),
      deltaMsPct: savedPct(a.wallMs, r.bill.elapsedMs + m.wallMs),
    });
    rawUsage.push({ id: t.id, a: a.usage, b: m.usage });     // A-07.2 audit trail
    vault.bus.emit("bench:progress", { done: tests.length, total: qs.questions.length, last: tests.at(-1) });
  }
  const sum = (f: (t: BenchTest) => number) => tests.reduce((n, t) => n + f(t), 0);
  const agg = {
    tokensA: sum(t => t.a.tokens), tokensB: sum(t => t.b.tokens),
    msA: sum(t => t.a.ms),         msB: sum(t => t.b.ms),
    tokensSavedPct: savedPct(sum(t => t.a.tokens), sum(t => t.b.tokens)),
    timeSavedPct:   savedPct(sum(t => t.a.ms),     sum(t => t.b.ms)),
    correctB: tests.filter(t => t.b.correct === true).length,
    pendingManual: tests.filter(t => t.b.correct === "manual").length,
    total: tests.length,
  };
  const verdict: BenchRun["verdict"] =
    agg.pendingManual > 0 ? "PENDING" :
    agg.tokensSavedPct >= qs.passBar.tokensSavedPct &&
    agg.timeSavedPct   >= qs.passBar.timeSavedPct &&
    agg.correctB === agg.total ? "PASS" : "FAIL";

  const run: BenchRun = { at: new Date().toISOString(), machine: os.hostname(),
                          model: opts.model ?? "default", passBar: qs.passBar,
                          tests, agg, verdict, rawUsage };
  await writeFileAtomic(
    vault.abs(`_brain/bench/runs/${run.at.replace(/[:.]/g, "-")}.json`),
    JSON.stringify(run, null, 2),
  );
  return run;
}

// R-07.8: if the brain loses, point at the three highest-leverage knobs based on
// which questions fell back or misrouted. Pure heuristics.
export function suggestKnobs(run: BenchRun): string[] {
  const losers = run.tests.filter(t => t.b.correct === false || t.deltaTokensPct < 0);
  if (!losers.length) return [];
  return [
    `pin the files these questions should hit (cortextra pin <path> "<desc>"): ${losers.map(l => l.id).join(", ")}`,
    "add topic entries for missed keywords (cortextra topics set <token> <path>)",
    "lower engine.minScore a notch if recalls fell back to low confidence",
  ];
}
