import { join } from "node:path";
import { readFile } from "node:fs/promises";
import { writeFileAtomic } from "../memory/atomic";

export type EngineConfig = {
  minScore: number;
  topK: number;
  slice: { sectionLines: number; fallbackBefore: number; fallbackAfter: number };
  pointer: { proseThreshold: number; serveLines: number; maxHops: number };
  ask: { evidenceCapBytes: number };
  weights: { catalogue: number; name: number; topic: number; prefix: number; heading: number };
  stoplist?: { add?: string[]; remove?: string[] };
};

// Stale memories are an OPT-IN lifecycle feature. "flag" only surfaces them
// (badge in the UI, info line in doctor); "trash" moves them to the restorable
// trash on explicit doctor --fix. Nothing ever hard-deletes a memory directly.
export type StaleAction = "flag" | "trash";
export type MemoriesConfig = {
  stale: { enabled: boolean; afterDays: number; action: StaleAction };
};

// All optional; unset keys fall back to the shipped look. departments maps a
// lowercased department (top folder) name to a #rrggbb override.
export type ThemeConfig = {
  background?: string;
  accent?: string;
  edges?: string;
  edgesAccent?: string;
  departments?: Record<string, string>;
};

export type VaultConfig = {
  version: number;
  vaultId: string;
  name: string;
  hubNote: string;                       // "auto" | vault-relative path
  brainDir: string;
  exclude: string[];
  departments: { mode: "topFolders"; overrides: Record<string, string>; order: string[] };
  satellites: { mode: "attachments+domains" | "custom" | "off"; custom: Array<{ label: string; icon?: string; linksToDept?: string }> };
  engine: EngineConfig;
  trash: { retentionDays: number };      // 0 = keep trash forever (never purge)
  memories: MemoriesConfig;
  ui: { theme: ThemeConfig };
  indexing: { extensions: string[] };    // note extensions to index (default ["md"])
  [key: string]: unknown;                // unknown keys preserved on write (R-03.2)
};

// The proven defaults from the source system (D-12, PRD-01 section 10).
export const DEFAULT_ENGINE: EngineConfig = {
  minScore: 4,
  topK: 1,
  slice: { sectionLines: 26, fallbackBefore: 10, fallbackAfter: 16 },
  pointer: { proseThreshold: 160, serveLines: 45, maxHops: 1 },   // maxHops hard-capped at 1 in code
  ask: { evidenceCapBytes: 9216 },
  weights: { catalogue: 3, name: 4, topic: 4, prefix: 1, heading: 2 },
  stoplist: { add: [], remove: [] },
};

export const DEFAULT_EXCLUDE = [
  ".obsidian/**", "_brain/.trash/**", "_brain/.journal",
  ".trash/**", "node_modules/**", ".git/**", "**/*.excalidraw.md",
];

export function defaultConfig(name: string, vaultId: string): VaultConfig {
  return {
    version: 1,
    vaultId,
    name,
    hubNote: "auto",
    brainDir: "_brain",
    exclude: [...DEFAULT_EXCLUDE],
    departments: { mode: "topFolders", overrides: {}, order: [] },
    satellites: { mode: "attachments+domains", custom: [] },
    engine: structuredClone(DEFAULT_ENGINE),
    trash: { retentionDays: 30 },
    memories: { stale: { enabled: false, afterDays: 180, action: "flag" } },
    ui: { theme: {} },
    indexing: { extensions: ["md"] },
  };
}

function deepMerge<T>(base: T, over: Partial<T>): T {
  if (Array.isArray(base) || Array.isArray(over)) return (over ?? base) as T;
  if (typeof base === "object" && base && typeof over === "object" && over) {
    const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
    for (const [k, v] of Object.entries(over as Record<string, unknown>)) {
      const bv = (base as Record<string, unknown>)[k];
      out[k] = bv !== undefined && typeof bv === "object" && !Array.isArray(bv) &&
               typeof v === "object" && v !== null && !Array.isArray(v)
        ? deepMerge(bv, v) : v ?? bv;
    }
    return out as T;
  }
  return (over ?? base) as T;
}

export const configPath = (vaultPath: string, brainDir = "_brain") =>
  join(vaultPath, brainDir, "config.json");

// Loads _brain/config.json, filling any missing key with the shipped default
// and preserving unknown keys (forward compatibility, R-03.2).
export async function loadConfig(vaultPath: string): Promise<VaultConfig | null> {
  let raw: string;
  try { raw = await readFile(configPath(vaultPath), "utf8"); }
  catch { return null; }
  const parsed = JSON.parse(raw) as Partial<VaultConfig>;
  const base = defaultConfig(parsed.name ?? "Vault", parsed.vaultId ?? "");
  return deepMerge(base, parsed);
}

export async function saveConfig(vaultPath: string, cfg: VaultConfig): Promise<void> {
  await writeFileAtomic(configPath(vaultPath, String(cfg.brainDir ?? "_brain")),
                        JSON.stringify(cfg, null, 2) + "\n");
}
