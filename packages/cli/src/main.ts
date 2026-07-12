#!/usr/bin/env bun
import { Command } from "commander";
import { resolve, join } from "node:path";
import { existsSync, readFileSync } from "node:fs";
import { recall } from "@cortextra/core/engine/recall";
import { remember } from "@cortextra/core/memory/remember";
import { forget, restore, purge, pin, unpin, bootstrapProposals } from "@cortextra/core/memory/forget";
import { doctor } from "@cortextra/core/memory/doctor";
import { initBrain, installClaudeMd, installAgentsMd } from "@cortextra/core/vault/init";
import { addVault, removeVault, useVault, loadRegistry } from "@cortextra/core/vault/registry";
import { ROUTING_BLOCK, MCP_JSON_SNIPPET, MCP_CLI_LINE } from "@cortextra/core/vault/claudemd";
import { writeFileAtomic } from "@cortextra/core/memory/atomic";
import { pickVault, pickVaultPath } from "./vaultArg";
import { copy } from "./clipboard";
import { runClaude } from "./claudeAdapter";
import { receipt, renderSlice, renderSuggestions, out, err } from "./render";
import { CliError } from "./errors";

export const VERSION = "0.1.0";

const cli = new Command("cortextra").version(VERSION)
  .option("--vault <ref>", "vault id, name, or path (default: active)")
  .option("--json", "machine output on stdout")
  .option("--quiet")
  .configureOutput({ writeErr: (s) => process.stderr.write(s) });

function run(fn: (...a: never[]) => Promise<void>): (...a: never[]) => Promise<void> {
  return async (...a) => {
    try { await fn(...a); }
    catch (e) {
      if (e instanceof CliError) { err(e.message); process.exit(e.exitCode); }
      err(e instanceof Error ? e.message : String(e));
      process.exit(3);
    }
  };
}

// ---- init -------------------------------------------------------------------
cli.command("init [path]")
  .description("create _brain/ + config in a vault")
  .option("--name <name>")
  .option("--claude-md", "append the second-brain routing block to CLAUDE.md")
  .action(run(async (path: string | undefined, opts: { name?: string; claudeMd?: boolean }) => {
    const target = resolve(path ?? ".");
    const { cfg, created } = await initBrain(target, { name: opts.name, claudeMd: opts.claudeMd });
    out(created ? `initialized brain in ${target} (vault "${cfg.name}", id ${cfg.vaultId})`
                : `brain already present in ${target} (vault "${cfg.name}")`);
  }));

// ---- vaults -----------------------------------------------------------------
const vaults = cli.command("vaults").description("registry management (PRD-03)");
vaults.command("add <path>")
  .option("--name <name>")
  .option("--yes", "init without confirmation when _brain/ is missing")
  .action(run(async (path: string, opts: { name?: string; yes?: boolean }) => {
    const abs = resolve(path);
    if (!existsSync(join(abs, "_brain", "config.json"))) {
      if (!opts.yes && !process.stdout.isTTY)
        throw new CliError(4, `${abs} has no _brain/. Re-run with --yes to init it.`);
      if (!opts.yes) {
        out(`${abs} has no _brain/. Initializing one (ctrl-c to abort)...`);
      }
      await initBrain(abs, { name: opts.name });
    }
    const v = await addVault(abs);
    out(`registered "${v.name}" (${v.id}) at ${v.path}`);
  }));
vaults.command("list").action(run(async () => {
  const reg = await loadRegistry();
  if (!reg.vaults.length) return out("no vaults registered. Run: cortextra vaults add <path>");
  for (const v of reg.vaults)
    out(`${v.id === reg.activeVaultId ? "*" : " "} ${v.name}  ${v.path}  (${v.id})`);
}));
vaults.command("use <ref>").action(run(async (ref: string) => {
  const v = await useVault(ref);
  out(`active vault: ${v.name} (${v.path})`);
}));
vaults.command("remove <ref>").action(run(async (ref: string) => {
  const v = await removeVault(ref);
  if (!v) throw new CliError(3, `no registered vault matches "${ref}"`);
  out(`removed ${v.name} from this machine's registry (vault untouched)`);
}));

// ---- recall / ask -----------------------------------------------------------
cli.command("recall <question>")
  .description("steps 1-6: print slice + scoreboard + receipt")
  .option("--trace", "full 8-step dump")
  .action(run(async (question: string, opts: { trace?: boolean }, cmd: Command) => {
    const g = cmd.optsWithGlobals() as { vault?: string; json?: boolean };
    const v = await pickVault(g);
    const r = await recall(v, question);
    v.close();
    if (g.json) return out(JSON.stringify(r, null, 2));
    if (r.error) { renderSuggestions(r); process.exit(2); }
    renderSlice(r, opts.trace);
    out(receipt(r.bill));
  }));

cli.command("ask <question>")
  .description("recall + buildAsk; copies the packed prompt to the clipboard")
  .option("--print").option("--no-copy").option("--run").option("--model <m>")
  .action(run(async (question: string,
      opts: { print?: boolean; copy?: boolean; run?: boolean; model?: string }, cmd: Command) => {
    const g = cmd.optsWithGlobals() as { vault?: string; json?: boolean };
    const v = await pickVault(g);
    const r = await recall(v, question);
    v.close();
    if (r.error || !r.prompt) { renderSuggestions(r); process.exit(2); }
    if (opts.run) {
      const m = await runClaude(r.prompt, { model: opts.model });   // neutral cwd (R-04.3)
      if (g.json) return out(JSON.stringify({ recall: r, model: m }, null, 2));
      out(m.answer);
      out(receipt(r.bill) + `\nmodel: ${m.tokens} tokens · ${(m.wallMs / 1000).toFixed(1)}s ` +
          `· $${m.costUsd.toFixed(4)} · turns: ${m.numTurns ?? 1}`);
      return;
    }
    if (g.json) return out(JSON.stringify(r, null, 2));
    if (opts.print || opts.copy === false || !(await copy(r.prompt))) out(r.prompt);  // downgrade, exit 0 (R-04.2)
    else out("prompt copied to clipboard");
    out(receipt(r.bill));
  }));

// ---- memory -----------------------------------------------------------------
cli.command("remember <text>")
  .option("--title <t>").option("--topic <csv>")
  .action(run(async (text: string, opts: { title?: string; topic?: string }, cmd: Command) => {
    const v = await pickVault(cmd.optsWithGlobals() as { vault?: string });
    const m = await remember(v, text, { title: opts.title,
      topics: opts.topic?.split(",").map(s => s.trim()).filter(Boolean), source: "cli" });
    v.close();
    out(`saved ${m.id}`);
  }));

cli.command("forget <id>")
  .option("--purge", "skip the trash (confirmed hard delete)")
  .action(run(async (id: string, opts: { purge?: boolean }, cmd: Command) => {
    const v = await pickVault(cmd.optsWithGlobals() as { vault?: string });
    try {
      const { trashPath } = await forget(v, id);
      if (opts.purge) { await v.removeRel(trashPath); out(`purged ${id}`); }
      else out(`moved to trash: ${trashPath} (cortextra restore ${id} to undo)`);
    } catch (e) {
      if (e instanceof Error && e.message.includes("E_NOT_FOUND"))
        throw new CliError(2, `no memory with id ${id}`);
      throw e;
    } finally { v.close(); }
  }));

cli.command("restore <id>").action(run(async (id: string, _o: unknown, cmd: Command) => {
  const v = await pickVault(cmd.optsWithGlobals() as { vault?: string });
  try {
    const { notePath } = await restore(v, id);
    out(`restored ${id} -> ${notePath}`);
  } catch (e) {
    if (e instanceof Error && e.message.includes("E_NOT_IN_TRASH"))
      throw new CliError(2, `nothing in trash for id ${id}`);
    throw e;
  } finally { v.close(); }
}));

cli.command("pin <path> <description>")
  .option("--keywords <csv>")
  .action(run(async (path: string, description: string, opts: { keywords?: string }, cmd: Command) => {
    const v = await pickVault(cmd.optsWithGlobals() as { vault?: string });
    const p = await pin(v, path, description,
      opts.keywords?.split(",").map(s => s.trim()).filter(Boolean));
    v.close();
    out(`pinned ${p.id}: ${p.line}`);
  }));

cli.command("unpin <path>").action(run(async (path: string, _o: unknown, cmd: Command) => {
  const v = await pickVault(cmd.optsWithGlobals() as { vault?: string });
  try { await unpin(v, path); out(`unpinned ${path}`); }
  catch (e) {
    if (e instanceof Error && e.message.includes("E_NOT_FOUND"))
      throw new CliError(2, `no pin for ${path}`);
    throw e;
  } finally { v.close(); }
}));

// ---- topics -----------------------------------------------------------------
const topics = cli.command("topics").description("the topic map (R-02.3)");
topics.command("list").action(run(async (_o: unknown, cmd: Command) => {
  const v = await pickVault(cmd.optsWithGlobals() as { vault?: string });
  const entries = Object.entries(v.topics.topics);
  if (!entries.length) out("(no topics)");
  for (const [tok, path] of entries) out(`${tok} -> ${path}`);
  v.close();
}));
topics.command("set <token> <path>").action(run(async (token: string, path: string, _o: unknown, cmd: Command) => {
  const v = await pickVault(cmd.optsWithGlobals() as { vault?: string });
  v.topics.topics[token.toLowerCase()] = path.replace(/\\/g, "/");
  await v.saveTopics();
  v.close();
  out(`${token.toLowerCase()} -> ${path}`);
}));
topics.command("rm <token>").action(run(async (token: string, _o: unknown, cmd: Command) => {
  const v = await pickVault(cmd.optsWithGlobals() as { vault?: string });
  delete v.topics.topics[token.toLowerCase()];
  await v.saveTopics();
  v.close();
  out(`removed ${token.toLowerCase()}`);
}));

// ---- index ------------------------------------------------------------------
const index = cli.command("index").description("catalogue + cache maintenance");
index.command("doctor")
  .option("--fix")
  .action(run(async (opts: { fix?: boolean }, cmd: Command) => {
    const g = cmd.optsWithGlobals() as { vault?: string; json?: boolean };
    const v = await pickVault(g);
    const findings = await doctor(v, !!opts.fix);
    v.close();
    if (g.json) { out(JSON.stringify(findings, null, 2)); }
    else if (!findings.length) out("doctor: all clear");
    else for (const f of findings) out(`${f.severity.toUpperCase().padEnd(5)} ${f.code}: ${f.detail}`);
    if (findings.some(f => !f.detail.endsWith("[fixed]") && f.severity !== "info")) process.exit(1);
  }));
index.command("rebuild").action(run(async (_o: unknown, cmd: Command) => {
  const v = await pickVault(cmd.optsWithGlobals() as { vault?: string });
  v.cache.transaction(() => {
    for (const t of ["files", "name_tokens", "heading_tokens", "headings", "links",
                     "tags", "catalogue", "aliases", "domains"])
      v.cache.db.exec(`DELETE FROM ${t}`);
  });
  const s = await v.scan();
  await v.reloadBrain();
  v.close();
  out(`rebuilt cache: ${s.total} files scanned`);
}));
index.command("bootstrap")
  .option("--yes", "write without confirmation")
  .option("--top <n>", "how many high-degree notes to propose", "20")
  .action(run(async (opts: { yes?: boolean; top: string }, cmd: Command) => {
    const v = await pickVault(cmd.optsWithGlobals() as { vault?: string });
    const proposals = bootstrapProposals(v, parseInt(opts.top, 10));
    if (!proposals.length) { out("nothing to propose (no unpinned high-degree notes)"); v.close(); return; }
    for (const p of proposals) out(`${String(p.backlinks).padStart(4)} backlinks  ${p.line}`);
    if (!opts.yes) { out("\nre-run with --yes to write these pin lines"); v.close(); return; }
    for (const p of proposals) {
      const desc = p.line.split(" | ")[2];
      await pin(v, p.path, desc);
    }
    v.close();
    out(`pinned ${proposals.length} notes`);
  }));

// ---- stats ------------------------------------------------------------------
cli.command("stats").action(run(async (_o: unknown, cmd: Command) => {
  const g = cmd.optsWithGlobals() as { vault?: string; json?: boolean };
  const v = await pickVault(g);
  const s = v.stats();
  v.close();
  if (g.json) return out(JSON.stringify(s, null, 2));
  out(`vault:    ${s.name} (${s.path})`);
  out(`files:    ${s.files} markdown · ${s.allFiles} total`);
  out(`links:    ${s.links}`);
  out(`memories: ${s.memories} · pins: ${s.pins} · topics: ${s.topics}`);
  out(`cache:    last full scan ${s.cacheAge ?? "never"} · watcher ${s.watcher}`);
  out(`departments:`);
  for (const d of s.departments) out(`  ${String(d.count).padStart(6)}  ${d.name}`);
}));

// ---- serve / app ------------------------------------------------------------
cli.command("serve")
  .description("start daemon: HTTP+WS+static web on 127.0.0.1:4780")
  .option("--port <port>", "port", "4780")
  .option("--host <host>", "bind address (requires --token off-localhost, D-10)")
  .option("--token <token>")
  .option("--open", "open the browser")
  .action(run(async (opts: { port: string; host?: string; token?: string; open?: boolean }, cmd: Command) => {
    const g = cmd.optsWithGlobals() as { vault?: string };
    if (opts.host && opts.host !== "127.0.0.1" && !opts.token)
      throw new CliError(4, "--host requires --token (vault contents are never exposed accidentally, D-10)");
    const { serveDaemon } = await import("@cortextra/server");
    await serveDaemon({ port: parseInt(opts.port, 10), host: opts.host, token: opts.token,
                        vaultRef: g.vault, open: !!opts.open });
  }));

cli.command("app")
  .description("ensure daemon running, open browser to the UI")
  .action(run(async (_o: unknown, cmd: Command) => {
    const g = cmd.optsWithGlobals() as { vault?: string };
    const port = 4780;
    const up = await fetch(`http://127.0.0.1:${port}/api/health`).then(r => r.ok).catch(() => false);
    if (!up) {
      const args = [process.argv[0], process.argv[1], "serve"];
      if (g.vault) args.push("--vault", g.vault);
      Bun.spawn(args, { stdout: "ignore", stderr: "ignore", stdin: "ignore" });
      for (let i = 0; i < 50; i++) {
        await new Promise(r => setTimeout(r, 200));
        if (await fetch(`http://127.0.0.1:${port}/api/health`).then(r => r.ok).catch(() => false)) break;
      }
    }
    const url = `http://127.0.0.1:${port}`;
    const opener = process.platform === "win32" ? ["cmd", "/c", "start", "", url]
      : process.platform === "darwin" ? ["open", url] : ["xdg-open", url];
    Bun.spawn(opener, { stdout: "ignore", stderr: "ignore" });
    out(`cortextra is up at ${url}`);
  }));

// ---- mcp --------------------------------------------------------------------
cli.command("mcp")
  .description("run MCP server on stdio (for Claude Code/Desktop)")
  .option("--http <port>", "also serve streamable HTTP")
  .option("--setup", "print/write .mcp.json and the CLAUDE.md/AGENTS.md routing blocks")
  .action(run(async (opts: { http?: string; setup?: boolean }, cmd: Command) => {
    const g = cmd.optsWithGlobals() as { vault?: string };
    if (opts.setup) {
      const vaultPath = await pickVaultPath(g.vault ?? ".");
      const mcpPath = join(vaultPath, ".mcp.json");
      if (!existsSync(mcpPath)) {
        await writeFileAtomic(mcpPath, MCP_JSON_SNIPPET + "\n");
        out(`wrote ${mcpPath}:`);
      } else out(`${mcpPath} already exists; snippet for reference:`);
      out(MCP_JSON_SNIPPET);
      const wrote = await installClaudeMd(vaultPath);
      out(wrote ? "appended the routing block to CLAUDE.md:" : "CLAUDE.md already routed:");
      out(ROUTING_BLOCK);
      const agents = await installAgentsMd(vaultPath);
      out(agents ? "appended the same routing block to AGENTS.md (Cursor, Antigravity, Codex, …)"
                 : "AGENTS.md already routed");
      const { installSkill } = await import("@cortextra/core/vault/init");
      const skill = await installSkill(vaultPath);
      out(skill ? "installed .claude/skills/cortextra-brain/SKILL.md"
                : ".claude/skills/cortextra-brain/SKILL.md is up to date");
      out(`\nCLI registration alternative:\n  ${MCP_CLI_LINE}`);
      return;
    }
    const { startMcp } = await import("@cortextra/mcp");
    await startMcp({ vaultRef: g.vault, httpPort: opts.http ? parseInt(opts.http, 10) : undefined });
  }));

// ---- bench ------------------------------------------------------------------
const benchCmd = cli.command("bench")
  .description("PRD-07 harness: same questions, default session vs the brain")
  .option("--questions <file>")
  .option("--baseline-only").option("--brain-only")
  .option("--model <m>")
  .action(run(async (opts: { questions?: string; baselineOnly?: boolean;
                             brainOnly?: boolean; model?: string }, cmd: Command) => {
    const g = cmd.optsWithGlobals() as { vault?: string; json?: boolean };
    const v = await pickVault(g);
    const { loadQuestions } = await import("@cortextra/core/bench/questions");
    const { bench, suggestKnobs } = await import("@cortextra/core/bench/run");
    const qs = await loadQuestions(v, opts.questions);
    const arm = opts.baselineOnly ? "baseline" as const : opts.brainOnly ? "brain" as const : "both" as const;
    const run_ = await bench(v, qs, { model: opts.model, arm });
    v.close();
    if (g.json) return out(JSON.stringify(run_, null, 2));
    out(`bench ${run_.verdict} — tokens saved ${run_.agg.tokensSavedPct.toFixed(1)}% ` +
        `(bar ${run_.passBar.tokensSavedPct}%) · time saved ${run_.agg.timeSavedPct.toFixed(1)}% ` +
        `(bar ${run_.passBar.timeSavedPct}%) · correct ${run_.agg.correctB}/${run_.agg.total}` +
        (run_.agg.pendingManual ? ` · ${run_.agg.pendingManual} pending manual` : ""));
    out("");
    out("id   | A tokens |  A ms   | B tokens |  B ms   | Δtok%  | Δms%   | correct");
    for (const t of run_.tests)
      out(`${t.id.padEnd(4)} | ${String(t.a.tokens).padStart(8)} | ${String(Math.round(t.a.ms)).padStart(7)} | ` +
          `${String(t.b.tokens).padStart(8)} | ${String(Math.round(t.b.ms)).padStart(7)} | ` +
          `${t.deltaTokensPct.toFixed(1).padStart(6)} | ${t.deltaMsPct.toFixed(1).padStart(6)} | ${t.b.correct}`);
    out("");
    out(`measured ${run_.at} with headless claude -p sessions in ${v.path}; tokens = input +`);
    out(`cache write + cache read + output as reported by the CLI. Facts already sitting in an`);
    out(`always-loaded index are where default Claude is instantly fast; the brain's edge is`);
    out(`deep facts, multi-file questions, and saving memories.`);
    if (run_.verdict === "FAIL")
      for (const s of suggestKnobs(run_)) out(`knob: ${s}`);
    if (run_.verdict !== "PASS") process.exit(1);
  }));
benchCmd.command("init").action(run(async (_o: unknown, cmd: Command) => {
  const v = await pickVault(cmd.optsWithGlobals() as { vault?: string });
  const { initQuestions } = await import("@cortextra/core/bench/questions");
  const p = await initQuestions(v);
  v.close();
  out(`questions template at ${p} — edit it to match your vault`);
}));

// ---- dev --------------------------------------------------------------------
const dev = cli.command("dev").description("development helpers");
dev.command("synth [out]")
  .description("generate the synthetic fixture vault (PRD-07 R-07.2)")
  .option("--files <n>", "file count", "35000")
  .option("--seed <n>", "prng seed", "7")
  .action(run(async (outDir: string | undefined, opts: { files: string; seed: string }) => {
    const { synth } = await import("@cortextra/core/bench/synth");
    const target = resolve(outDir ?? "fixtures/synth");
    const t0 = performance.now();
    await synth(target, parseInt(opts.files, 10), parseInt(opts.seed, 10));
    out(`synth vault at ${target} (${opts.files} files, seed ${opts.seed}) in ` +
        `${((performance.now() - t0) / 1000).toFixed(1)}s`);
  }));

cli.parseAsync().catch((e) => {
  err(e instanceof Error ? e.message : String(e));
  process.exit(e instanceof CliError ? e.exitCode : 3);
});
