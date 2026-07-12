import { existsSync } from "node:fs";
import { resolve, join } from "node:path";
import { Vault } from "@cortextra/core/vault/vault";
import { loadRegistry, findVault, activeVault } from "@cortextra/core/vault/registry";
import { CliError } from "./errors";

// --vault <id|name|path>, default: the registry's active vault (PRD-04 §2).
export async function pickVaultPath(ref?: string): Promise<string> {
  if (ref) {
    const asPath = resolve(ref);
    if (existsSync(join(asPath, "_brain", "config.json"))) return asPath;
    const reg = await loadRegistry();
    const hit = findVault(reg, ref);
    if (hit) return hit.path;
    throw new CliError(3, `no vault matches "${ref}" (not a brain folder, not registered)`);
  }
  const active = await activeVault();
  if (!active)
    throw new CliError(3, "no active vault. Run: cortextra vaults add <path>  (or pass --vault)");
  return active.path;
}

export async function pickVault(opts: { vault?: string }): Promise<Vault> {
  const path = await pickVaultPath(opts.vault);
  try { return await Vault.open(path); }
  catch (e) {
    if (e instanceof Error && e.message.includes("E_NO_BRAIN"))
      throw new CliError(4, e.message);
    throw new CliError(3, e instanceof Error ? e.message : String(e));
  }
}
