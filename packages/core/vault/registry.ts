import { join, resolve } from "node:path";
import { mkdir, readFile } from "node:fs/promises";
import { writeFileAtomic } from "../memory/atomic";
import { loadConfig } from "./config";
import { cortextraHome } from "./vault";

export type RegVault = { id: string; name: string; path: string; lastOpened: string };
export type Registry = { version: number; activeVaultId: string | null; vaults: RegVault[] };

const EMPTY: Registry = { version: 1, activeVaultId: null, vaults: [] };
const file = (home?: string) => join(home ?? cortextraHome(), "registry.json");

export async function loadRegistry(home?: string): Promise<Registry> {
  try { return { ...EMPTY, ...JSON.parse(await readFile(file(home), "utf8")) }; }
  catch { return structuredClone(EMPTY); }   // missing or corrupt: start clean, it is convenience only
}

export async function saveRegistry(r: Registry, home?: string): Promise<void> {
  await mkdir(home ?? cortextraHome(), { recursive: true });
  await writeFileAtomic(file(home), JSON.stringify(r, null, 2));
}

// vaults add: _brain/config.json must already exist (init runs first when the
// caller confirmed it). Upsert keyed by vaultId so the same synced vault on
// three machines is one identity with three local paths (R-03.1).
export async function addVault(path: string, opts: { home?: string } = {}): Promise<RegVault> {
  const absPath = resolve(path);
  const cfg = await loadConfig(absPath);
  if (!cfg || !cfg.vaultId) throw new Error(`E_NO_BRAIN: ${absPath} has no _brain/config.json`);
  const r = await loadRegistry(opts.home);
  const entry: RegVault = { id: cfg.vaultId, name: cfg.name, path: absPath,
                            lastOpened: new Date().toISOString() };
  const i = r.vaults.findIndex(v => v.id === entry.id);
  if (i >= 0) r.vaults[i] = entry; else r.vaults.push(entry);
  if (!r.activeVaultId) r.activeVaultId = entry.id;
  await saveRegistry(r, opts.home);
  return entry;
}

export async function removeVault(ref: string, home?: string): Promise<RegVault | null> {
  const r = await loadRegistry(home);
  const v = findVault(r, ref);
  if (!v) return null;
  r.vaults = r.vaults.filter(x => x.id !== v.id);
  if (r.activeVaultId === v.id) r.activeVaultId = r.vaults[0]?.id ?? null;
  await saveRegistry(r, home);
  return v;
}

export async function useVault(ref: string, home?: string): Promise<RegVault> {
  const r = await loadRegistry(home);
  const v = findVault(r, ref);
  if (!v) throw new Error(`E_NOT_FOUND: no registered vault matches "${ref}"`);
  r.activeVaultId = v.id;
  v.lastOpened = new Date().toISOString();
  await saveRegistry(r, home);
  return v;
}

export function findVault(r: Registry, ref: string): RegVault | null {
  const abs = resolve(ref);
  return r.vaults.find(v => v.id === ref) ??
         r.vaults.find(v => v.name.toLowerCase() === ref.toLowerCase()) ??
         r.vaults.find(v => resolve(v.path) === abs) ?? null;
}

export async function activeVault(home?: string): Promise<RegVault | null> {
  const r = await loadRegistry(home);
  return r.vaults.find(v => v.id === r.activeVaultId) ?? null;
}
