import { join, basename, resolve, dirname } from "node:path";
import { mkdir, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { writeFileAtomic } from "../memory/atomic";
import { defaultConfig, configPath, type VaultConfig } from "./config";
import { ROUTING_BLOCK, SKILL_MD } from "./claudemd";

const INDEX_SEED = [
  "# Brain catalogue", "",
  "One line per memory or pinned document. Managed by Cortextra (`cortextra remember`,",
  "`cortextra pin`); edit through the tools, not by hand.", "",
].join("\n");

// cortextra init: create _brain/ + config in any markdown folder (R-03.2, R-03.3).
// Idempotent: an existing brain is left untouched and returned as-is.
export async function initBrain(vaultPath: string,
    opts: { name?: string; claudeMd?: boolean } = {}): Promise<{ cfg: VaultConfig; created: boolean }> {
  const abs = resolve(vaultPath);
  if (existsSync(configPath(abs))) {
    const cfg = JSON.parse(await readFile(configPath(abs), "utf8")) as VaultConfig;
    if (opts.claudeMd) await installClaudeMd(abs);
    return { cfg, created: false };
  }
  let name = opts.name;
  if (!name) {
    // R-03.12: the one permitted .obsidian peek, for a default display name only
    try {
      const app = JSON.parse(await readFile(join(abs, ".obsidian", "app.json"), "utf8"));
      if (typeof app?.vaultName === "string") name = app.vaultName;
    } catch { /* not an Obsidian vault or no name configured */ }
  }
  const cfg = defaultConfig(name ?? basename(abs), randomUUID());
  await mkdir(join(abs, "_brain", "memories"), { recursive: true });
  await mkdir(join(abs, "_brain", ".trash"), { recursive: true });
  await mkdir(join(abs, "_brain", "bench", "runs"), { recursive: true });
  await writeFileAtomic(configPath(abs), JSON.stringify(cfg, null, 2) + "\n");
  await writeFileAtomic(join(abs, "_brain", "index.md"), INDEX_SEED);
  await writeFileAtomic(join(abs, "_brain", "topics.json"),
    JSON.stringify({ version: 1, topics: {} }, null, 2) + "\n");
  if (opts.claudeMd) await installClaudeMd(abs);
  return { cfg, created: true };
}

// R-04.8: appended, never overwritten.
async function installRoutingBlock(vaultPath: string, filename: string): Promise<boolean> {
  const p = join(resolve(vaultPath), filename);
  const existing = existsSync(p) ? await readFile(p, "utf8") : "";
  if (existing.includes("## Second brain routing")) return false;
  await writeFileAtomic(p, (existing ? existing.trimEnd() + "\n\n" : "") + ROUTING_BLOCK + "\n");
  return true;
}

export const installClaudeMd = (vaultPath: string) => installRoutingBlock(vaultPath, "CLAUDE.md");

// AGENTS.md is the vendor-neutral counterpart of CLAUDE.md, read by Cursor,
// Windsurf, Google Antigravity, OpenAI Codex, Gemini CLI, and most other agents.
export const installAgentsMd = (vaultPath: string) => installRoutingBlock(vaultPath, "AGENTS.md");

// The cortextra-brain Claude Code skill; machine-managed, safe to overwrite so
// upgrades propagate. Like CLAUDE.md/.mcp.json this is an explicit-action
// exception to the "only _brain/" write rule.
export async function installSkill(vaultPath: string): Promise<boolean> {
  const p = join(resolve(vaultPath), ".claude", "skills", "cortextra-brain", "SKILL.md");
  const existing = existsSync(p) ? await readFile(p, "utf8") : null;
  if (existing === SKILL_MD) return false;
  await mkdir(dirname(p), { recursive: true });
  await writeFileAtomic(p, SKILL_MD);
  return true;
}

export function isObsidianVault(vaultPath: string): boolean {
  return existsSync(join(resolve(vaultPath), ".obsidian"));
}
