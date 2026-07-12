import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { existsSync } from "node:fs";
import { resolve, join } from "node:path";
import { recall } from "@cortextra/core/engine/recall";
import { remember } from "@cortextra/core/memory/remember";
import { forget } from "@cortextra/core/memory/forget";
import { parseMemoryNote } from "@cortextra/core/memory/note";
import { Vault } from "@cortextra/core/vault/vault";
import { loadRegistry, findVault, activeVault } from "@cortextra/core/vault/registry";
import { logActivity } from "@cortextra/core/vault/activity";

export const VERSION = "0.1.0";

// One Vault per path, opened lazily; every tool takes an optional vault override
// (R-03.13, PRD-04 §4).
const vaults = new Map<string, Vault>();
let defaultRef: string | undefined;

async function resolveRef(ref?: string): Promise<string> {
  const r = ref ?? defaultRef;
  if (r) {
    const asPath = resolve(r);
    if (existsSync(join(asPath, "_brain", "config.json"))) return asPath;
    const reg = await loadRegistry();
    const hit = findVault(reg, r);
    if (hit) return hit.path;
    throw new Error(`no vault matches "${r}"`);
  }
  const active = await activeVault();
  if (!active) throw new Error("no active vault; register one with: cortextra vaults add <path>");
  return active.path;
}

export async function pickVault(ref?: string): Promise<Vault> {
  const path = await resolveRef(ref);
  let v = vaults.get(path);
  if (!v) { v = await Vault.open(path); vaults.set(path, v); }
  return v;
}

const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });

// Fire-and-forget entry in the machine-local activity log (~/.cortextra/activity)
// so the panel's Connections card can show live MCP traffic.
const track = (v: Vault, tool: string, detail?: string) =>
  void logActivity(v.cfg.vaultId, { source: "mcp", tool, detail });

export function buildServer(): McpServer {
  const server = new McpServer({ name: "cortextra", version: VERSION });

  server.tool(
    "brain_recall",
    "Answer factual questions about this vault. Call this BEFORE reading or searching " +
    "vault files yourself; it returns the exact evidence in one step.",
    { question: z.string(), vault: z.string().optional() },
    async ({ question, vault }) => {
      const v = await pickVault(vault);
      track(v, "brain_recall", question);
      const r = await recall(v, question);
      if (r.error === "E_LOW_CONFIDENCE" || r.error === "E_NO_KEYWORDS")
        return text(
          `No confident match. Closest candidates:\n` +
          r.scoreboard.slice(0, 3).map(s => `- ${s.path} (score ${s.score})`).join("\n") +
          `\nAsk the user to clarify rather than guessing.`);
      if (r.error) return text(`recall error: ${r.error}`);
      const via = r.via ? ` (via pointer from ${r.via.from})` : "";
      return text(
        `EVIDENCE from ${r.slice!.path}, lines ${r.slice!.startLine}-${r.slice!.endLine}${via}:\n` +
        `"""\n${r.slice!.text}\n"""\n` +
        `Top candidates: ${r.scoreboard.slice(0, 3).map(s => `${s.path}(${s.score})`).join(", ")}\n` +
        `bill: ${(r.bill.bytesRead / 1024).toFixed(1)}KB read · ${r.bill.elapsedMs.toFixed(1)}ms · 0 tokens`);
    });

  server.tool(
    "brain_remember",
    "Persist a fact the user asked to save.",
    { text: z.string(), title: z.string().optional(),
      topics: z.array(z.string()).optional(), vault: z.string().optional() },
    async (a) => {
      const v = await pickVault(a.vault);
      const m = await remember(v, a.text,
        { title: a.title, topics: a.topics, source: "mcp" });
      track(v, "brain_remember", m.id);
      return text(`saved ${m.id} → ${m.notePath}\ncatalogue line: ${m.line}`);
    });

  server.tool(
    "brain_forget",
    "Move a saved memory to the brain's trash (restorable).",
    { id: z.string(), vault: z.string().optional() },
    async (a) => {
      const v = await pickVault(a.vault);
      const { trashPath } = await forget(v, a.id);
      track(v, "brain_forget", a.id);
      return text(`forgot ${a.id} → ${trashPath} (restorable with cortextra restore ${a.id})`);
    });

  server.tool(
    "brain_list_memories",
    "List saved memories, optionally filtered by free text or topic.",
    { query: z.string().optional(), topic: z.string().optional(),
      limit: z.number().optional(), vault: z.string().optional() },
    async (a) => {
      const v = await pickVault(a.vault);
      track(v, "brain_list_memories", a.query ?? a.topic);
      const limit = a.limit ?? 20;
      const rows: string[] = [];
      for (const e of v.catalogue.entries) {
        if (e.kind !== "M") continue;
        let title = e.description, topics: string[] = [], created = "";
        try {
          const n = parseMemoryNote(await v.readFileRel(`${e.target}.md`));
          title = n.title || title; topics = n.topics; created = n.created ?? "";
        } catch { /* keep catalogue values */ }
        if (a.topic && !topics.includes(a.topic.toLowerCase())) continue;
        if (a.query) {
          const q = a.query.toLowerCase();
          if (!`${e.id} ${title} ${e.keywords.join(" ")}`.toLowerCase().includes(q)) continue;
        }
        rows.push(`${e.id} | ${title} | [${topics.join(", ")}] | ${created}`);
        if (rows.length >= limit) break;
      }
      return text(rows.length ? rows.join("\n") : "(no memories match)");
    });

  server.tool(
    "brain_topics",
    "Read the topic map, or set/remove a topic → owner-file mapping.",
    { set: z.object({ token: z.string(), path: z.string() }).optional(),
      remove: z.string().optional(), vault: z.string().optional() },
    async (a) => {
      const v = await pickVault(a.vault);
      track(v, "brain_topics", a.set ? `set ${a.set.token}` : a.remove ? `remove ${a.remove}` : undefined);
      if (a.set) {
        v.topics.topics[a.set.token.toLowerCase()] = a.set.path.replace(/\\/g, "/");
        await v.saveTopics();
      }
      if (a.remove) {
        delete v.topics.topics[a.remove.toLowerCase()];
        await v.saveTopics();
      }
      const entries = Object.entries(v.topics.topics);
      return text(entries.length
        ? entries.map(([t, p]) => `${t} -> ${p}`).join("\n") : "(no topics)");
    });

  server.tool(
    "brain_stats",
    "Vault counts: files, links, memories, cache age, active vault.",
    { vault: z.string().optional() },
    async (a) => {
      const v = await pickVault(a.vault);
      track(v, "brain_stats");
      const s = v.stats();
      return text(
        `vault: ${s.name} (${s.vaultId})\npath: ${s.path}\nfiles: ${s.files} markdown\n` +
        `links: ${s.links}\nmemories: ${s.memories} · pins: ${s.pins} · topics: ${s.topics}\n` +
        `cache: ${s.cacheAge ?? "never"} · watcher: ${s.watcher}`);
    });

  return server;
}

export async function startMcp(opts: { vaultRef?: string; httpPort?: number } = {}): Promise<void> {
  defaultRef = opts.vaultRef;
  const server = buildServer();
  if (opts.httpPort) {
    // Optional streamable HTTP for remote setups (token-gated off-localhost, D-10)
    const { StreamableHTTPServerTransport } =
      await import("@modelcontextprotocol/sdk/server/streamableHttp.js");
    const { createServer } = await import("node:http");
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    await server.connect(transport);
    createServer((req, res) => { void transport.handleRequest(req, res); })
      .listen(opts.httpPort, "127.0.0.1");
    console.error(`cortextra mcp: streamable HTTP on 127.0.0.1:${opts.httpPort}`);
    return;
  }
  await server.connect(new StdioServerTransport());
}
