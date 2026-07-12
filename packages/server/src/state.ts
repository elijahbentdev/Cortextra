import { Vault } from "@cortextra/core/vault/vault";
import { watchVault } from "@cortextra/core/vault/watch";
import { loadRegistry, findVault, activeVault, useVault } from "@cortextra/core/vault/registry";

export class Bus {
  private socks = new Set<{ send(s: string): void }>();
  subscribe(ws: { send(s: string): void }) { this.socks.add(ws); }
  unsubscribe(ws: { send(s: string): void }) { this.socks.delete(ws); }
  emit(type: string, payload: unknown) {
    const msg = JSON.stringify({ type, payload });
    for (const ws of this.socks) try { ws.send(msg); } catch { this.socks.delete(ws); }
  }
}

export class ServerState {
  vault!: Vault;
  bus = new Bus();
  version: string;
  private stopWatch: (() => Promise<void>) | null = null;
  private unbridge: (() => void) | null = null;

  constructor(version: string) { this.version = version; }

  async openVault(path: string): Promise<void> {
    // R-03.13: the new vault loads before the old one is released
    const next = await Vault.open(path);
    const stop = watchVault(next);
    const unbridge = next.bus.onAny((type, payload) => this.bus.emit(type, payload));
    const old = this.vault, oldStop = this.stopWatch, oldUnbridge = this.unbridge;
    this.vault = next; this.stopWatch = stop; this.unbridge = unbridge;
    if (oldUnbridge) oldUnbridge();
    if (oldStop) await oldStop().catch(() => undefined);
    if (old) old.close();
  }

  async switchVault(ref: string): Promise<void> {
    const reg = await loadRegistry();
    const target = findVault(reg, ref);
    if (!target) throw new Error(`E_NOT_FOUND: no registered vault matches "${ref}"`);
    await this.openVault(target.path);
    await useVault(target.id);
    this.bus.emit("vault:switched", { id: target.id, name: target.name, path: target.path });
  }

  async start(vaultRef?: string): Promise<void> {
    if (vaultRef) {
      const reg = await loadRegistry();
      const hit = findVault(reg, vaultRef);
      await this.openVault(hit ? hit.path : vaultRef);
    } else {
      const active = await activeVault();
      if (!active) throw new Error("no active vault. Run: cortextra vaults add <path>");
      await this.openVault(active.path);
    }
  }

  async stop(): Promise<void> {
    if (this.unbridge) this.unbridge();
    if (this.stopWatch) await this.stopWatch().catch(() => undefined);
    if (this.vault) this.vault.close();
  }
}
