import { test, expect, describe } from "bun:test";
import { bench, suggestKnobs, type QuestionSet, type ClaudeRunner } from "../bench/run";
import { synth, mulberry32 } from "../bench/synth";
import { openFixture, emptyTempVault } from "./helpers";
import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const QS = (over: Partial<QuestionSet["passBar"]> = {}): QuestionSet => ({
  version: 1,
  passBar: { tokensSavedPct: 40, timeSavedPct: 40, requireAllCorrect: true, ...over },
  questions: [
    { id: "T1", q: "which tts voice do we use", expect: ["William", "AU English"] },
  ],
});

// Hermetic runner: canned tokens per arm (PRD-07 §7's stub shim, in-process).
const runner = (aTokens: number, bTokens: number, aMs: number, bMs: number,
                answer = "Voice: William (AU English) — Tools.md"): ClaudeRunner =>
  async (_prompt, opts) =>
    opts.cwd                                        // arm A runs with cwd = vault path
      ? { answer, tokens: aTokens, usage: { input_tokens: aTokens }, costUsd: 0.01,
          wallMs: aMs, numTurns: 4 }
      : { answer, tokens: bTokens, usage: { input_tokens: bTokens }, costUsd: 0.002,
          wallMs: bMs, numTurns: 1 };

describe("bench harness (R-07.6, A-07.1, A-07.8)", () => {
  test("verdict math: exactly 40.0% saved passes, 39.9% fails", async () => {
    const v = await openFixture("tts-vault");
    // 1000 -> 600 tokens = 40.0% saved; time 10s -> 5s = 50%
    let run = await bench(v, QS(), { runner: runner(1000, 600, 10_000, 5_000) });
    expect(run.agg.tokensSavedPct).toBeCloseTo(40.0, 5);
    expect(run.verdict).toBe("PASS");
    // 1000 -> 601 tokens = 39.9% saved
    run = await bench(v, QS(), { runner: runner(1000, 601, 10_000, 5_000) });
    expect(run.verdict).toBe("FAIL");
    v.close();
  });

  test("fail on time even when tokens pass", async () => {
    const v = await openFixture("tts-vault");
    const run = await bench(v, QS(), { runner: runner(1000, 100, 10_000, 9_000) });
    expect(run.agg.tokensSavedPct).toBeGreaterThan(40);
    expect(run.verdict).toBe("FAIL");
    v.close();
  });

  test("one wrong answer fails regardless of savings (A-07.1)", async () => {
    const v = await openFixture("tts-vault");
    const run = await bench(v, QS(), {
      runner: runner(10_000, 10, 60_000, 10, "No idea, sorry.") });
    expect(run.agg.tokensSavedPct).toBeGreaterThan(90);
    expect(run.verdict).toBe("FAIL");
    expect(suggestKnobs(run)).toHaveLength(3);       // R-07.8 knob suggestions
    v.close();
  });

  test("manual questions produce PENDING", async () => {
    const v = await openFixture("tts-vault");
    const qs = QS();
    qs.questions = [{ id: "T2", q: "tts voice", expect: [], verify: "manual" }];
    const run = await bench(v, qs, { runner: runner(1000, 100, 10_000, 100) });
    expect(run.verdict).toBe("PENDING");
    expect(run.agg.pendingManual).toBe(1);
    v.close();
  });

  test("run JSON persists to _brain/bench/runs with the raw usage audit (A-07.2)", async () => {
    const v = await openFixture("tts-vault");
    const run = await bench(v, QS(), { runner: runner(1000, 100, 10_000, 100) });
    const files = await v.listDir("_brain/bench/runs");
    expect(files.length).toBe(1);
    const persisted = JSON.parse(await v.readFileRel(`_brain/bench/runs/${files[0]}`));
    expect(persisted.verdict).toBe(run.verdict);
    expect(persisted.rawUsage[0].a.input_tokens).toBe(1000);
    v.close();
  });

  test("A-07.8: a runner crash mid-bench leaves no corrupted run file", async () => {
    const v = await openFixture("tts-vault");
    const qs = QS();
    qs.questions = [...qs.questions, { id: "T2", q: "tts voice again", expect: ["William"] }];
    let calls = 0;
    const dying: ClaudeRunner = async (p, o) => {
      if (++calls >= 3) throw new Error("claude was killed");
      return runner(1000, 100, 1000, 100)(p, o);
    };
    await expect(bench(v, qs, { runner: dying })).rejects.toThrow("claude was killed");
    expect((await v.listDir("_brain/bench/runs")).length).toBe(0);
    v.close();
  });

  test("recall failure inside bench raises a BenchError", async () => {
    const v = await openFixture("tts-vault");
    const qs = QS();
    qs.questions = [{ id: "TX", q: "zzzz qqqq xxxx", expect: ["?"] }];
    await expect(bench(v, qs, { runner: runner(1, 1, 1, 1) })).rejects.toThrow("recall failed");
    v.close();
  });
});

describe("synthetic vault (R-07.2, A-07.7)", () => {
  test("mulberry32 is deterministic", () => {
    const a = mulberry32(7), b = mulberry32(7);
    for (let i = 0; i < 100; i++) expect(a()).toBe(b());
  });

  test("two same-seed runs produce byte-identical vaults", async () => {
    const dir1 = mkdtempSync(join(tmpdir(), "cortextra-synth-a-"));
    const dir2 = mkdtempSync(join(tmpdir(), "cortextra-synth-b-"));
    await synth(dir1, 120, 7);
    await synth(dir2, 120, 7);
    const read = async (root: string) => {
      const out = new Map<string, string>();
      const walk = async (rel: string) => {
        for (const e of readdirSync(join(root, rel), { withFileTypes: true })) {
          const r = rel ? `${rel}/${e.name}` : e.name;
          if (e.isDirectory()) await walk(r);
          else out.set(r, await Bun.file(join(root, r)).text());
        }
      };
      await walk("");
      return out;
    };
    const [m1, m2] = [await read(dir1), await read(dir2)];
    expect([...m1.keys()].sort()).toEqual([...m2.keys()].sort());
    for (const [k, v] of m1) expect(m2.get(k), k).toBe(v);
  });

  test("golden files answer the golden questions", async () => {
    const { vaultPath, home } = emptyTempVault();
    await synth(vaultPath, 60, 7);
    const { Vault } = await import("../vault/vault");
    const { recall } = await import("../engine/recall");
    const v = await Vault.open(vaultPath, { home });
    const r = await recall(v, "which tts voice do we use");
    expect(r.prompt).toContain("Voice: William (AU English)");
    v.close();
  });
});
