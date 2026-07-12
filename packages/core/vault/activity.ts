import { join } from "node:path";
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { cortextraHome } from "./vault";

// Machine-local MCP/tool activity log, one jsonl per vault under ~/.cortextra.
// Telemetry for the panel's Connections card only: it lives outside the vault
// (no sync noise, no writes into user data) and every call is fire-and-forget.
export type ActivityEvent = {
  at: string;                                  // ISO timestamp
  source: "cli" | "mcp" | "ui";
  tool: string;                                // e.g. "brain_recall"
  detail?: string;                             // question / memory id, truncated
};

const dir = (home?: string) => join(home ?? cortextraHome(), "activity");
const file = (vaultId: string, home?: string) => join(dir(home), `${vaultId}.jsonl`);
const CAP = 500;

export async function logActivity(vaultId: string, ev: Omit<ActivityEvent, "at">,
                                  home?: string): Promise<void> {
  if (!vaultId) return;
  try {
    await mkdir(dir(home), { recursive: true });
    const line = JSON.stringify({ at: new Date().toISOString(), ...ev,
                                  detail: ev.detail?.slice(0, 200) }) + "\n";
    await appendFile(file(vaultId, home), line, "utf8");
  } catch { /* telemetry only — never fail the actual operation */ }
}

export async function readActivity(vaultId: string, limit = 50,
                                   home?: string): Promise<ActivityEvent[]> {
  try {
    const raw = await readFile(file(vaultId, home), "utf8");
    const lines = raw.trimEnd().split("\n");
    if (lines.length > CAP * 2)                // opportunistic compaction
      await writeFile(file(vaultId, home), lines.slice(-CAP).join("\n") + "\n", "utf8");
    return lines.slice(-limit).reverse()
      .map(l => { try { return JSON.parse(l) as ActivityEvent; } catch { return null; } })
      .filter((x): x is ActivityEvent => x !== null);
  } catch { return []; }
}
