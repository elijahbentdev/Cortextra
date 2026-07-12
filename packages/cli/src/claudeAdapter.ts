import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CliError } from "./errors";

// Versioned field map: a claude CLI format change is a one-object fix here (R-04.3).
const F = { answer: "result", usage: "usage", cost: "total_cost_usd",
            ms: "duration_ms", session: "session_id", turns: "num_turns" } as const;

export type ModelRun = { answer: string; tokens: number; usage: Record<string, number>;
                         costUsd: number; wallMs: number; numTurns: number | null; sessionId: string };

export function parseClaudeJson(stdout: string): ModelRun {
  const j = JSON.parse(stdout);
  const u = (j[F.usage] ?? {}) as Record<string, number>;
  const tokens = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) +
                 (u.cache_read_input_tokens ?? 0) + (u.output_tokens ?? 0);
  return { answer: String(j[F.answer] ?? ""), tokens, usage: u,
           costUsd: Number(j[F.cost] ?? 0), wallMs: Number(j[F.ms] ?? 0),
           numTurns: j[F.turns] ?? null, sessionId: String(j[F.session] ?? "") };
}

export async function runClaude(prompt: string,
    opts: { cwd?: string; model?: string; extraArgs?: string[] } = {}): Promise<ModelRun> {
  const bin = process.env.CORTEXTRA_CLAUDE_BIN ?? "claude";     // test shim hook (PRD-07 §7)
  if (!Bun.which(bin))
    throw new CliError(5, "claude CLI not found. Install: https://docs.claude.com/en/docs/claude-code/overview");
  const args = ["-p", prompt, "--output-format", "json", ...(opts.extraArgs ?? [])];
  if (opts.model) args.push("--model", opts.model);
  const proc = Bun.spawn([bin, ...args], {
    cwd: opts.cwd ?? mkdtempSync(join(tmpdir(), "cortextra-neutral-")),  // no CLAUDE.md, no project context
    stdout: "pipe", stderr: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
  if (code !== 0) throw new CliError(5, `claude exited ${code}: ${stderr.slice(0, 400)}`);
  return parseClaudeJson(stdout);
}
