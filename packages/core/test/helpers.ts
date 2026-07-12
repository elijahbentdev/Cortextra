import { mkdtempSync, cpSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_ENGINE, type EngineConfig } from "../vault/config";
import { Vault } from "../vault/vault";

export const engineCfg = (over: Partial<EngineConfig> = {}): EngineConfig =>
  ({ ...structuredClone(DEFAULT_ENGINE), ...over });

export const fixturesDir = fileURLToPath(new URL("../../../fixtures/golden/", import.meta.url));

// Copy a golden fixture vault into a temp dir with an isolated CORTEXTRA_HOME so
// tests never touch the real ~/.cortextra or the committed fixture.
export function tempVaultFrom(fixture: string): { vaultPath: string; home: string } {
  const base = mkdtempSync(join(tmpdir(), "cortextra-test-"));
  const vaultPath = join(base, "vault");
  const home = join(base, "home");
  cpSync(join(fixturesDir, fixture), vaultPath, { recursive: true });
  mkdirSync(home, { recursive: true });
  return { vaultPath, home };
}

export function emptyTempVault(): { vaultPath: string; home: string } {
  const base = mkdtempSync(join(tmpdir(), "cortextra-test-"));
  const vaultPath = join(base, "vault");
  const home = join(base, "home");
  mkdirSync(vaultPath, { recursive: true });
  mkdirSync(home, { recursive: true });
  return { vaultPath, home };
}

export async function openFixture(fixture: string): Promise<Vault> {
  const { vaultPath, home } = tempVaultFrom(fixture);
  return Vault.open(vaultPath, { home });
}
