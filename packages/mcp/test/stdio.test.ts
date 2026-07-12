import { test, expect, describe, afterAll } from "bun:test";
import { mkdtempSync, cpSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// End-to-end over REAL stdio: spawn `cortextra mcp --vault <path>` exactly the way
// Claude Code does from .mcp.json, and speak newline-delimited JSON-RPC to it.
// Proves the transport + tool registration, not just the handlers.
const fixtures = fileURLToPath(new URL("../../../fixtures/golden/", import.meta.url));
const cliMain = fileURLToPath(new URL("../../cli/src/main.ts", import.meta.url));

const dir = mkdtempSync(join(tmpdir(), "cortextra-mcp-"));
const vaultPath = join(dir, "vault");
cpSync(join(fixtures, "tts-vault"), vaultPath, { recursive: true });
mkdirSync(join(dir, "home"), { recursive: true });

const proc = Bun.spawn([process.execPath, cliMain, "mcp", "--vault", vaultPath], {
  stdin: "pipe", stdout: "pipe", stderr: "ignore",
  env: { ...process.env, CORTEXTRA_HOME: join(dir, "home") },
});
afterAll(() => { proc.kill(); });

// newline-delimited JSON reader over the child's stdout
const decoder = new TextDecoder();
let buf = "";
const reader = proc.stdout.getReader();
async function nextMessage(): Promise<Record<string, any>> {
  for (;;) {
    const nl = buf.indexOf("\n");
    if (nl >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (line) return JSON.parse(line);
      continue;
    }
    const { done, value } = await reader.read();
    if (done) throw new Error("mcp server closed stdout");
    buf += decoder.decode(value, { stream: true });
  }
}
function send(msg: Record<string, unknown>): void {
  proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\n");
  proc.stdin.flush();
}
async function request(id: number, method: string, params?: unknown): Promise<any> {
  send({ id, method, ...(params !== undefined ? { params } : {}) });
  for (;;) {
    const m = await nextMessage();
    if (m.id === id) return m;
  }
}

describe("MCP over stdio (what Claude Code speaks)", () => {
  test("initialize handshake", async () => {
    const r = await request(1, "initialize", {
      protocolVersion: "2024-11-05", capabilities: {},
      clientInfo: { name: "cortextra-test", version: "0" },
    });
    expect(r.result.serverInfo.name).toBe("cortextra");
    send({ method: "notifications/initialized" });
  }, 20_000);

  test("tools/list exposes the six brain tools", async () => {
    const r = await request(2, "tools/list");
    const names = r.result.tools.map((t: { name: string }) => t.name).sort();
    expect(names).toEqual(["brain_forget", "brain_list_memories", "brain_recall",
                           "brain_remember", "brain_stats", "brain_topics"]);
  }, 20_000);

  test("brain_recall answers from the vault with evidence", async () => {
    const r = await request(3, "tools/call", {
      name: "brain_recall", arguments: { question: "which tts voice do we use" },
    });
    const text = r.result.content[0].text as string;
    expect(text).toContain("William");
    expect(text).toContain("EVIDENCE from Tools.md");
    expect(text).toContain("0 tokens");                    // deterministic path, no model
  }, 20_000);

  test("brain_remember writes a memory and reports the catalogue line", async () => {
    const r = await request(4, "tools/call", {
      name: "brain_remember",
      arguments: { text: "The MCP stdio pipeline works end to end.", topics: ["mcp"] },
    });
    const text = r.result.content[0].text as string;
    expect(text).toMatch(/saved M-\d{8}-\d{6}-/);
    expect(text).toContain("catalogue line: - M-");
  }, 20_000);
});
