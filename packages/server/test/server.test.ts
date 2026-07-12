import { test, expect, describe, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, cpSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { addVault } from "@cortextra/core/vault/registry";
import { ServerState, startServer, decodeGraph, SERVER_VERSION } from "../src/index";

const fixtures = fileURLToPath(new URL("../../../fixtures/golden/", import.meta.url));

let state: ServerState;
let server: ReturnType<typeof startServer>;
let base: string;

beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), "cortextra-server-"));
  const vaultPath = join(dir, "vault");
  cpSync(join(fixtures, "tts-vault"), vaultPath, { recursive: true });
  const home = join(dir, "home");
  mkdirSync(home, { recursive: true });
  process.env.CORTEXTRA_HOME = home;
  await addVault(vaultPath);
  state = new ServerState(SERVER_VERSION);
  await state.start();
  server = startServer(state, { port: 0 });
  base = `http://127.0.0.1:${server.port}`;
});
afterAll(async () => { server?.stop(true); await state?.stop(); });

const get = (p: string) => fetch(base + p);
const post = (p: string, body?: unknown) => fetch(base + p, {
  method: "POST", headers: { "content-type": "application/json" },
  body: body === undefined ? undefined : JSON.stringify(body) });

describe("HTTP API (PRD-04 §3)", () => {
  test("health reports version, vault, watcher", async () => {
    const h = await (await get("/api/health")).json();
    expect(h.version).toBe(SERVER_VERSION);
    expect(h.vault.name).toBe("TTS Fixture");
    expect(["watching", "polling", "off"]).toContain(h.watcher);
  });

  test("recall returns the full RecallResult", async () => {
    const r = await (await post("/api/recall", { question: "which tts voice do we use" })).json();
    expect(r.scoreboard[0].path).toBe("Tools.md");
    expect(r.prompt).toContain("Voice: William (AU English)");
    expect(r.bill.tokensSpent).toBe(0);
  });

  test("graph.bin decodes to the same snapshot as /api/graph (R-04.4)", async () => {
    const bin = new Uint8Array(await (await get("/api/graph.bin")).arrayBuffer());
    const g = decodeGraph(bin);
    const j = await (await get("/api/graph")).json();
    expect(g.n).toBe(j.nodes.length);
    expect(Array.from(g.edges)).toEqual(j.edges);
    expect(g.tail.hub).toBe(j.hub);
    expect(g.tail.paths[g.tail.hub]).toBe("CLAUDE.md");
  });

  test("memories lifecycle over the API (A-06.1 backend)", async () => {
    const created = await (await post("/api/memories",
      { text: "The API remembers this.", topics: ["api"] })).json();
    expect(created.id).toMatch(/^M-/);
    let rows = await (await get("/api/memories")).json();
    expect(rows.find((r: { id: string }) => r.id === created.id)).toBeDefined();

    const del = await fetch(`${base}/api/memories/${created.id}`, { method: "DELETE" });
    expect(del.status).toBe(200);
    rows = await (await get("/api/memories")).json();
    expect(rows.find((r: { id: string }) => r.id === created.id)).toBeUndefined();

    const trash = await (await get("/api/memories/trash")).json();
    expect(trash.find((t: { id: string }) => t.id === created.id)).toBeDefined();

    const rest = await post(`/api/memories/${created.id}/restore`);
    expect(rest.status).toBe(200);
    rows = await (await get("/api/memories")).json();
    expect(rows.find((r: { id: string }) => r.id === created.id)).toBeDefined();
  });

  test("file preview is read-only markdown with backlinks", async () => {
    const f = await (await get("/api/file?path=Tools.md")).json();
    expect(f.content).toContain("Voice: William");
    expect(f.backlinks).toContain("CLAUDE.md");
    expect((await get("/api/file?path=../etc/passwd")).status).toBe(400);
    expect((await get("/api/file?path=_brain/config.json")).status).toBe(400);
  });

  test("config PUT round-trips and re-applies engine keys", async () => {
    const cfg = await (await get("/api/config")).json();
    cfg.engine.minScore = 5;
    const put = await fetch(`${base}/api/config`, { method: "PUT",
      headers: { "content-type": "application/json" }, body: JSON.stringify(cfg) });
    expect(put.status).toBe(200);
    const back = await (await get("/api/config")).json();
    expect(back.engine.minScore).toBe(5);
    back.engine.minScore = 4;
    await fetch(`${base}/api/config`, { method: "PUT",
      headers: { "content-type": "application/json" }, body: JSON.stringify(back) });
  });

  test("doctor endpoint mirrors the CLI doctor", async () => {
    const findings = await (await get("/api/doctor")).json();
    expect(Array.isArray(findings)).toBe(true);
  });

  test("danger zone requires the typed vault name (R-06.12)", async () => {
    const noConfirm = await post("/api/danger/purge-trash", { confirm: "wrong" });
    expect(noConfirm.status).toBe(403);
    const ok = await post("/api/danger/purge-trash", { confirm: "TTS Fixture" });
    expect(ok.status).toBe(200);
  });

  test("WS emits graph:delta when a memory is created (A-04.7)", async () => {
    const ws = new WebSocket(`ws://127.0.0.1:${server.port}/ws`);
    const gotDelta = new Promise<Record<string, unknown>>((resolvePromise) => {
      ws.onmessage = (ev) => {
        const msg = JSON.parse(String(ev.data));
        if (msg.type === "graph:delta") resolvePromise(msg.payload);
      };
    });
    await new Promise(r => { ws.onopen = r; });
    const t0 = Date.now();
    await post("/api/memories", { text: "ws delta test", topics: ["ws"] });
    const payload = await gotDelta;
    expect(Date.now() - t0).toBeLessThan(500);
    expect(payload.added?.[0]).toContain("_brain/memories/");
    ws.close();
  });

  test("memories carry a stale flag (false while stale detection is off)", async () => {
    const rows = await (await get("/api/memories")).json();
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect(r.stale).toBe(false);
  });

  test("activity log round-trips through /api/activity", async () => {
    const { logActivity } = await import("@cortextra/core/vault/activity");
    await logActivity(state.vault.cfg.vaultId, { source: "mcp", tool: "brain_recall",
                                                 detail: "which tts voice" });
    const act = await (await get("/api/activity")).json();
    expect(act[0].tool).toBe("brain_recall");
    expect(act[0].source).toBe("mcp");
  });

  test("MCP status starts unwired; install writes .mcp.json + CLAUDE.md/AGENTS.md blocks", async () => {
    const before = await (await get("/api/mcp/status")).json();
    expect(before.mcpJsonInstalled).toBe(false);
    expect(before.agentsMdInstalled).toBe(false);
    const after = await (await post("/api/mcp/install")).json();
    expect(after.mcpJsonInstalled).toBe(true);
    expect(after.claudeMdInstalled).toBe(true);
    expect(after.agentsMdInstalled).toBe(true);
    const again = await (await post("/api/mcp/install")).json();   // idempotent
    expect(again.mcpJsonInstalled).toBe(true);
    expect(again.agentsMdInstalled).toBe(true);
  });
});
