// Gated live check (CI: claude-live job). Needs a real `claude` binary and auth.
// Covers A-04.3 (ask --run parity) and a 2-question mini bench.
import { mkdtempSync, cpSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

if (!Bun.which(process.env.CORTEXTRA_CLAUDE_BIN ?? "claude")) {
  console.error("claude CLI not found; skipping live checks (set CLAUDE_CODE_OAUTH_TOKEN in CI)");
  process.exit(0);
}

const base = mkdtempSync(join(tmpdir(), "cortextra-live-"));
const vaultPath = join(base, "vault");
cpSync(fileURLToPath(new URL("../fixtures/golden/tts-vault", import.meta.url)),
       vaultPath, { recursive: true });
mkdirSync(join(base, "home"), { recursive: true });
process.env.CORTEXTRA_HOME = join(base, "home");

const { Vault } = await import("@cortextra/core/vault/vault");
const { recall } = await import("@cortextra/core/engine/recall");
const { runClaude } = await import("@cortextra/cli/claudeAdapter");

const v = await Vault.open(vaultPath);
const r = await recall(v, "which tts voice do we use");
if (!r.prompt) throw new Error("recall failed");
const m = await runClaude(r.prompt, {});
console.log("answer:", m.answer);
if (!/william/i.test(m.answer)) throw new Error("A-04.3: answer did not quote William");
if ((m.numTurns ?? 1) !== 1) throw new Error(`A-04.3: expected 1 turn, got ${m.numTurns}`);
console.log(`ok — ${m.tokens} tokens · ${(m.wallMs / 1000).toFixed(1)}s · turns: ${m.numTurns ?? 1}`);

const { loadQuestions, initQuestions } = await import("@cortextra/core/bench/questions");
const { bench } = await import("@cortextra/core/bench/run");
await initQuestions(v);
const qs = await loadQuestions(v);
qs.questions = qs.questions.slice(0, 2);
const run = await bench(v, qs, {});
console.log(`bench ${run.verdict}: tokens saved ${run.agg.tokensSavedPct.toFixed(1)}%, ` +
            `time saved ${run.agg.timeSavedPct.toFixed(1)}%`);
v.close();
