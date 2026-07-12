import { join } from "node:path";
import { rm } from "node:fs/promises";
import { recall } from "@cortextra/core/engine/recall";
import { remember } from "@cortextra/core/memory/remember";
import { forget, restore, purge, edit, merge, trashDeletedAt, staleMemories } from "@cortextra/core/memory/forget";
import { readActivity } from "@cortextra/core/vault/activity";
import { installClaudeMd, installAgentsMd, installSkill } from "@cortextra/core/vault/init";
import { MCP_JSON_SNIPPET, MCP_CLI_LINE } from "@cortextra/core/vault/claudemd";
import { doctor } from "@cortextra/core/memory/doctor";
import { parseMemoryNote } from "@cortextra/core/memory/note";
import { buildGraph } from "@cortextra/core/vault/graph";
import { saveConfig, defaultConfig } from "@cortextra/core/vault/config";
import { writeFileAtomic } from "@cortextra/core/memory/atomic";
import { loadRegistry } from "@cortextra/core/vault/registry";
import { encodeGraph } from "./graphbin";
import type { ServerState } from "./state";

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
const bad = (msg: string, status = 400) => json({ error: msg }, status);

async function body<T>(req: Request): Promise<T> {
  try { return await req.json() as T; } catch { return {} as T; }
}

// Whether this vault is wired up for AI agents (.mcp.json + CLAUDE.md/AGENTS.md blocks).
async function mcpStatus(v: ServerState["vault"]) {
  let mcpJsonInstalled = false;
  try {
    const parsed = JSON.parse(await v.readFileRel(".mcp.json")) as
      { mcpServers?: Record<string, unknown> };
    mcpJsonInstalled = !!parsed?.mcpServers?.cortextra;
  } catch { /* absent or unparseable */ }
  let claudeMdInstalled = false;
  try { claudeMdInstalled = (await v.readFileRel("CLAUDE.md")).includes("## Second brain routing"); }
  catch { /* absent */ }
  let agentsMdInstalled = false;
  try { agentsMdInstalled = (await v.readFileRel("AGENTS.md")).includes("## Second brain routing"); }
  catch { /* absent */ }
  let skillInstalled = false;
  try { skillInstalled = (await v.readFileRel(".claude/skills/cortextra-brain/SKILL.md")).length > 0; }
  catch { /* absent */ }
  return { mcpJsonInstalled, claudeMdInstalled, agentsMdInstalled, skillInstalled,
           snippet: MCP_JSON_SNIPPET, cliLine: MCP_CLI_LINE };
}

// Gzip anything sizeable when the client accepts it (R-04.4 transfer budget).
function maybeGzip(req: Request, res: Response): Response {
  return res;   // Bun.serve applies content-encoding negotiation poorly with streams; handled at fetch()
}

export async function route(state: ServerState, req: Request, url: URL): Promise<Response | null> {
  const v = state.vault;
  const path = url.pathname;
  const method = req.method.toUpperCase();

  // ---- health + vaults ----
  if (path === "/api/health" && method === "GET") {
    const s = v.stats();
    return json({
      version: state.version, vault: { id: s.vaultId, name: s.name, path: s.path },
      cacheAge: s.cacheAge, watcher: s.watcher,
      claudeAvailable: !!Bun.which(process.env.CORTEXTRA_CLAUDE_BIN ?? "claude"),
      obsidian: await v.noteExists(".obsidian") || await v.noteExists(".obsidian/app.json"),
    });
  }
  if (path === "/api/vaults" && method === "GET") {
    const reg = await loadRegistry();
    const rows = [];
    for (const rv of reg.vaults) {
      const active = rv.id === v.cfg.vaultId;
      rows.push({ ...rv, active, ...(active ? {
        files: v.stats().files, memories: v.stats().memories, cacheAge: v.stats().cacheAge } : {}) });
    }
    return json({ active: v.cfg.vaultId, vaults: rows });
  }
  if (path === "/api/vaults/active" && method === "POST") {
    const { ref } = await body<{ ref: string }>(req);
    if (!ref) return bad("ref required");
    try { await state.switchVault(ref); } catch (e) { return bad(String(e), 404); }
    return json({ ok: true, active: state.vault.cfg.vaultId });
  }

  // ---- recall / ask ----
  if (path === "/api/recall" && method === "POST") {
    const { question } = await body<{ question: string; trace?: boolean }>(req);
    if (!question) return bad("question required");
    return json(await recall(v, question));       // the full RecallResult IS the trace (R-06.6)
  }
  if (path === "/api/ask" && method === "POST") {
    const { question } = await body<{ question: string }>(req);
    if (!question) return bad("question required");
    return json(await recall(v, question));
  }
  if (path === "/api/ask/run" && method === "POST") {
    const { question, model } = await body<{ question: string; model?: string }>(req);
    if (!question) return bad("question required");
    const r = await recall(v, question);
    if (r.error || !r.prompt) return json({ recall: r, error: r.error ?? "no prompt" }, 422);
    const { runClaude } = await import("@cortextra/cli/claudeAdapter");
    try {
      const m = await runClaude(r.prompt, { model });
      return json({ recall: r, model: m });
    } catch (e) { return bad(e instanceof Error ? e.message : String(e), 502); }
  }

  // ---- graph ----
  if (path === "/api/graph" && method === "GET") {
    const g = buildGraph(v, url.searchParams.get("view") === "folders" ? "folders" : "departments");
    return json({ nodes: [...Array(g.n)].map((_, i) => ({
      id: i, path: g.tail.paths[i], name: g.tail.paths[i].split("/").pop()!.replace(/\.md$/i, ""),
      dept: g.dept[i], type: g.type[i], size: g.size[i], degree: g.degree[i],
    })), edges: Array.from(g.edges), depts: g.tail.depts, hub: g.tail.hub, meta: g.tail.meta });
  }
  if (path === "/api/depts" && method === "GET")     // resolved palette for Settings
    return json(buildGraph(v, "departments").tail.depts);
  if (path === "/api/graph.bin" && method === "GET") {
    const g = buildGraph(v, url.searchParams.get("view") === "folders" ? "folders" : "departments");
    return maybeGzip(req, new Response(encodeGraph(g), {
      headers: { "content-type": "application/octet-stream" } }));
  }

  // ---- file preview ----
  if (path === "/api/file" && method === "GET") {
    const rel = (url.searchParams.get("path") ?? "").replace(/\\/g, "/");
    if (!rel || rel.includes("..")) return bad("bad path");
    const ext = rel.includes(".") ? rel.split(".").pop()!.toLowerCase() : "";
    if (!v.noteExts.has(ext)) return bad("indexed note types only");
    try {
      const content = await v.readFileRel(rel);
      const id = v.index.idFor(rel);
      const f = id !== undefined ? v.index.byId(id) : undefined;
      const backlinks: string[] = [];
      for (const other of v.index.all)
        for (const l of other.linksOut)
          if (v.index.resolve(l.raw, other.relPath) === rel) { backlinks.push(other.relPath); break; }
      return json({ path: rel, content, dept: f?.dept, tags: f?.tagList ?? [],
        outlinks: (f?.linksOut ?? []).map(l => v.index.resolve(l.raw, rel)).filter(Boolean),
        backlinks });
    } catch { return bad("not found", 404); }
  }

  // ---- memories CRUD ----
  if (path === "/api/memories" && method === "GET") {
    const staleIds = new Set(staleMemories(v).map(e => e.id));   // empty unless opted in
    const rows = [];
    for (const e of v.catalogue.entries) {
      if (e.kind !== "M") continue;
      const notePath = `${e.target}.md`;
      let created = "", source = "", title = e.description, topicList: string[] = [];
      try {
        const n = parseMemoryNote(await v.readFileRel(notePath));
        created = n.created ?? ""; source = n.source ?? ""; title = n.title || title;
        topicList = n.topics;
      } catch { /* listed from the catalogue even if the note is briefly unreadable */ }
      rows.push({ id: e.id, title, topics: topicList, keywords: e.keywords,
                  description: e.description, created, source, notePath,
                  stale: staleIds.has(e.id) });
    }
    return json(rows);
  }
  if (path === "/api/memories" && method === "POST") {
    const b = await body<{ text: string; title?: string; topics?: string[] }>(req);
    if (!b.text) return bad("text required");
    const m = await remember(v, b.text, { title: b.title, topics: b.topics, source: "ui" });
    return json(m, 201);
  }
  if (path === "/api/memories/trash" && method === "GET") {
    const names = await v.listDir("_brain/.trash");
    const retention = v.cfg.trash.retentionDays;
    return json(names.map(name => {
      const at = trashDeletedAt(name);
      const id = name.replace(/^.*__/, "").replace(/\.md$/, "");
      const days = at ? Math.max(0, retention - (Date.now() - at.getTime()) / 86_400_000) : retention;
      return { id, name, deletedAt: at?.toISOString() ?? null, daysUntilPurge: Math.ceil(days) };
    }));
  }
  if (path === "/api/memories/trash/empty" && method === "POST") {
    const gone = await purge(v, 0);
    return json({ purged: gone.length });
  }
  if (path === "/api/memories/merge" && method === "POST") {
    const { a, b } = await body<{ a: string; b: string }>(req);
    if (!a || !b) return bad("a and b required");
    try { return json(await merge(v, a, b)); }
    catch (e) { return bad(String(e), 404); }
  }
  const memMatch = /^\/api\/memories\/([^/]+)(\/restore|\/purge)?$/.exec(path);
  if (memMatch) {
    const id = decodeURIComponent(memMatch[1]);
    try {
      if (memMatch[2] === "/restore" && method === "POST") return json(await restore(v, id));
      if (memMatch[2] === "/purge" && method === "POST") {
        const names = (await v.listDir("_brain/.trash")).filter(f => f.endsWith(`__${id}.md`));
        for (const n of names) await v.removeRel(`_brain/.trash/${n}`);
        return json({ purged: names.length });
      }
      if (!memMatch[2] && method === "DELETE") return json(await forget(v, id));
      if (!memMatch[2] && (method === "PATCH" || method === "PUT"))
        return json(await edit(v, id, await body(req)));
      if (!memMatch[2] && method === "GET") {
        const e = v.catalogue.byId(id);
        if (!e) return bad("not found", 404);
        const raw = await v.readFileRel(`${e.target}.md`);
        return json({ entry: e, raw, note: parseMemoryNote(raw) });
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return bad(msg, msg.includes("NOT_FOUND") || msg.includes("NOT_IN_TRASH") ? 404 : 500);
    }
  }

  // ---- topics / config / layout ----
  if (path === "/api/topics" && method === "GET") return json(v.topics);
  if (path === "/api/topics" && method === "PUT") {
    const t = await body<{ topics: Record<string, string> }>(req);
    if (!t.topics) return bad("topics required");
    v.topics.topics = Object.fromEntries(
      Object.entries(t.topics).map(([k, p]) => [k.toLowerCase(), String(p).replace(/\\/g, "/")]));
    await v.saveTopics();
    return json(v.topics);
  }
  if (path === "/api/config" && method === "GET") return json(v.cfg);
  if (path === "/api/config" && method === "PUT") {
    const patch = await body<Record<string, unknown>>(req);
    delete patch.vaultId;                       // identity is minted once, never changed (R-03.2)
    Object.assign(v.cfg, patch);
    await saveConfig(v.path, v.cfg);
    await v.reloadBrain();
    state.bus.emit("config:changed", v.cfg);
    return json(v.cfg);
  }
  if (path === "/api/index-md" && method === "PUT") {
    const text = await req.text();
    await writeFileAtomic(join(v.brainDir, "index.md"), text.endsWith("\n") ? text : text + "\n");
    await v.reloadBrain();
    state.bus.emit("graph:delta", { updated: ["_brain/index.md"] });
    return json({ ok: true });
  }
  if (path === "/api/layout" && method === "GET") {
    try { return json(JSON.parse(await v.readBrainFile("layout.json"))); }
    catch { return json(null); }
  }
  if (path === "/api/layout" && method === "PUT") {
    const b = await req.text();
    JSON.parse(b);                              // validate before writing
    await writeFileAtomic(join(v.brainDir, "layout.json"), b);
    return json({ ok: true });
  }

  // ---- activity + MCP connections ----
  if (path === "/api/activity" && method === "GET") {
    const limit = Math.min(200, Number(url.searchParams.get("limit")) || 50);
    return json(await readActivity(v.cfg.vaultId, limit));
  }
  if (path === "/api/mcp/status" && method === "GET")
    return json({ ...(await mcpStatus(v)), activity: await readActivity(v.cfg.vaultId, 20) });
  if (path === "/api/mcp/install" && method === "POST") {
    // Explicit user action, same as `cortextra init --claude-md`: the only files
    // Cortextra ever touches outside _brain/ are .mcp.json, CLAUDE.md, AGENTS.md,
    // and the skill, here.
    const opts = await body<{ mcpJson?: boolean; claudeMd?: boolean }>(req);
    if (opts.mcpJson !== false) {
      let root: { mcpServers?: Record<string, unknown> } = {};
      try { root = JSON.parse(await v.readFileRel(".mcp.json")); } catch { /* fresh file */ }
      root.mcpServers = { ...(root.mcpServers ?? {}),
        cortextra: { command: "cortextra", args: ["mcp", "--vault", "."] } };
      await writeFileAtomic(v.abs(".mcp.json"), JSON.stringify(root, null, 2) + "\n");
    }
    if (opts.claudeMd !== false) {
      await installClaudeMd(v.path);
      await installAgentsMd(v.path);
      await installSkill(v.path);
    }
    return json(await mcpStatus(v));
  }

  // ---- doctor ----
  if (path === "/api/doctor" && method === "GET") {
    const findings = await doctor(v, false);
    return json(findings.map(f => ({ code: f.code, severity: f.severity, detail: f.detail })));
  }
  if (path === "/api/doctor/fix" && method === "POST") {
    const findings = await doctor(v, true);
    state.bus.emit("doctor:report", findings.map(f => ({ code: f.code, severity: f.severity, detail: f.detail })));
    return json(findings.map(f => ({ code: f.code, severity: f.severity, detail: f.detail })));
  }

  // ---- bench ----
  if (path === "/api/bench/run" && method === "POST") {
    const opts = await body<{ questions?: string; model?: string }>(req);
    const { loadQuestions } = await import("@cortextra/core/bench/questions");
    const { bench } = await import("@cortextra/core/bench/run");
    try {
      const qs = await loadQuestions(v, opts.questions);
      const result = await bench(v, qs, { model: opts.model });
      return json(result);
    } catch (e) { return bad(e instanceof Error ? e.message : String(e), 500); }
  }
  if (path === "/api/bench/runs" && method === "GET") {
    const names = (await v.listDir("_brain/bench/runs")).filter(n => n.endsWith(".json"));
    const runs = [];
    for (const n of names.sort().reverse()) {
      try {
        const r = JSON.parse(await v.readFileRel(`_brain/bench/runs/${n}`));
        runs.push({ id: n.replace(/\.json$/, ""), at: r.at, verdict: r.verdict, agg: r.agg });
      } catch { /* skip unreadable run */ }
    }
    return json(runs);
  }
  const benchRun = /^\/api\/bench\/runs\/([^/]+)(\/confirm)?$/.exec(path);
  if (benchRun) {
    const rel = `_brain/bench/runs/${decodeURIComponent(benchRun[1])}.json`;
    try {
      const run = JSON.parse(await v.readFileRel(rel));
      if (benchRun[2] === "/confirm" && method === "POST") {
        const { testId, correct } = await body<{ testId: string; correct: boolean }>(req);
        const t = run.tests.find((x: { id: string }) => x.id === testId);
        if (!t) return bad("no such test", 404);
        t.b.correct = correct;                  // manual confirm (R-07.7 PENDING flow)
        run.agg.correctB = run.tests.filter((x: { b: { correct: unknown } }) => x.b.correct === true).length;
        run.agg.pendingManual = run.tests.filter((x: { b: { correct: unknown } }) => x.b.correct === "manual").length;
        run.verdict = run.agg.pendingManual > 0 ? "PENDING" :
          run.agg.tokensSavedPct >= run.passBar.tokensSavedPct &&
          run.agg.timeSavedPct >= run.passBar.timeSavedPct &&
          run.agg.correctB === run.agg.total ? "PASS" : "FAIL";
        await writeFileAtomic(v.abs(rel), JSON.stringify(run, null, 2));
      }
      return json(run);
    } catch { return bad("not found", 404); }
  }

  // ---- danger zone (R-06.12) ----
  if (path.startsWith("/api/danger/") && method === "POST") {
    const { confirm } = await body<{ confirm: string }>(req);
    if (confirm !== v.cfg.name)
      return bad(`type the vault name ("${v.cfg.name}") to confirm`, 403);
    if (path === "/api/danger/rebuild-cache") {
      v.cache.transaction(() => {
        for (const t of ["files", "name_tokens", "heading_tokens", "headings", "links",
                         "tags", "catalogue", "aliases", "domains"])
          v.cache.db.exec(`DELETE FROM ${t}`);
      });
      await v.revalidateAll();
      return json({ ok: true });
    }
    if (path === "/api/danger/purge-trash") return json({ purged: (await purge(v, 0)).length });
    if (path === "/api/danger/rebake") {
      await rm(join(v.brainDir, "layout.json"), { force: true });
      return json({ ok: true });
    }
    if (path === "/api/danger/reset-config") {
      const fresh = defaultConfig(v.cfg.name, v.cfg.vaultId);
      Object.assign(v.cfg, fresh);
      await saveConfig(v.path, v.cfg);
      await v.reloadBrain();
      return json(v.cfg);
    }
    if (path === "/api/danger/remove-brain") {
      const files: Record<string, string> = {};
      for (const rel of await v.walkBrain()) {
        try { files[rel] = await v.readFileRel(rel); } catch { /* binary or gone */ }
      }
      await rm(v.brainDir, { recursive: true, force: true });
      return json({ removed: true, export: files });    // the final export rides the response
    }
  }
  if (path === "/api/export" && method === "GET") {
    const files: Record<string, string> = {};
    for (const rel of await v.walkBrain()) {
      try { files[rel] = await v.readFileRel(rel); } catch { /* skip binary */ }
    }
    return json({ vault: v.cfg.name, exportedAt: new Date().toISOString(), files });
  }

  return null;
}
