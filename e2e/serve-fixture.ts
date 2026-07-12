// Boots the daemon against a disposable copy of the tts fixture for e2e runs.
import { mkdtempSync, cpSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const base = mkdtempSync(join(tmpdir(), "cortextra-e2e-"));
const vaultPath = join(base, "vault");
const home = join(base, "home");
cpSync(fileURLToPath(new URL("../fixtures/golden/tts-vault", import.meta.url)),
       vaultPath, { recursive: true });
mkdirSync(home, { recursive: true });
process.env.CORTEXTRA_HOME = home;

const { addVault } = await import("@cortextra/core/vault/registry");
await addVault(vaultPath);
const { serveDaemon } = await import("@cortextra/server");
await serveDaemon({ port: 4781 });
