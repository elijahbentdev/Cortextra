import { test, expect, describe } from "bun:test";
import { join } from "node:path";
import { rmSync, readdirSync, statSync, writeFileSync, existsSync } from "node:fs";
import { Vault } from "../vault/vault";
import { initBrain } from "../vault/init";
import { loadRegistry, addVault, useVault, removeVault } from "../vault/registry";
import { recall } from "../engine/recall";
import { remember } from "../memory/remember";
import { doctor } from "../memory/doctor";
import { tempVaultFrom, emptyTempVault } from "./helpers";
import { buildGraph } from "../vault/graph";

describe("vault layer (PRD-03)", () => {
  test("A-03.1: init creates a valid brain on a plain md folder", async () => {
    const { vaultPath, home } = emptyTempVault();
    writeFileSync(join(vaultPath, "Note.md"), "# Note\nbody\n");
    const { cfg, created } = await initBrain(vaultPath, { name: "Fresh" });
    expect(created).toBe(true);
    expect(cfg.vaultId).toMatch(/^[0-9a-f-]{36}$/);
    expect(existsSync(join(vaultPath, "_brain/config.json"))).toBe(true);
    expect(existsSync(join(vaultPath, "_brain/index.md"))).toBe(true);
    expect(existsSync(join(vaultPath, "_brain/topics.json"))).toBe(true);
    // idempotent
    const again = await initBrain(vaultPath, { name: "Renamed" });
    expect(again.created).toBe(false);
    expect(again.cfg.vaultId).toBe(cfg.vaultId);
    const v = await Vault.open(vaultPath, { home });
    expect(v.stats().files).toBe(1);
    v.close();
  });

  test("edit on disk updates scoring after rescan (watcher path, A-03.3 core)", async () => {
    const { vaultPath, home } = tempVaultFrom("tts-vault");
    const v = await Vault.open(vaultPath, { home });
    writeFileSync(join(vaultPath, "Fresh.md"), "# Fresh\n\n## Zebra topic\nstripes\n");
    await v.rescanFile("Fresh.md");
    const r = await recall(v, "zebra topic fresh");
    expect(r.chosen?.path).toBe("Fresh.md");
    await v.removeFile("Fresh.md");
    const r2 = await recall(v, "zebra topic fresh");
    expect(r2.chosen?.path ?? "").not.toBe("Fresh.md");
    v.close();
  });

  test("A-03.5: losing the cache and reopening yields identical recall results", async () => {
    const { vaultPath, home } = tempVaultFrom("tts-vault");
    const v1 = await Vault.open(vaultPath, { home });
    const r1 = await recall(v1, "which tts voice do we use");
    v1.close();
    // a fresh CORTEXTRA_HOME = the cache file is gone; the vault is the only truth
    const home2 = join(home, "..", "home2");
    const v2 = await Vault.open(vaultPath, { home: home2 });
    const r2 = await recall(v2, "which tts voice do we use");
    expect(r2.prompt).toBe(r1.prompt);
    expect(r2.scoreboard.map(s => [s.path, s.score]))
      .toEqual(r1.scoreboard.map(s => [s.path, s.score]));
    v2.close();
  });

  test("warm start reuses the cache (no markdown rescans on unchanged vault)", async () => {
    const { vaultPath, home } = tempVaultFrom("tts-vault");
    const v1 = await Vault.open(vaultPath, { home });
    v1.close();
    const v2 = await Vault.open(vaultPath, { home });
    const s = await v2.scan();
    expect(s.scanned).toBe(0);
    v2.close();
  });

  test("R-03.13: registry add / use / remove round trip", async () => {
    const { vaultPath, home } = tempVaultFrom("tts-vault");
    const { vaultPath: second } = tempVaultFrom("pointer-vault");
    const a = await addVault(vaultPath, { home });
    expect(a.id).toBe("fixture-tts-vault");
    await addVault(second, { home });
    let reg = await loadRegistry(home);
    expect(reg.vaults).toHaveLength(2);
    expect(reg.activeVaultId).toBe("fixture-tts-vault");     // first add becomes active
    await useVault("Pointer Fixture", home);
    reg = await loadRegistry(home);
    expect(reg.activeVaultId).toBe("fixture-pointer-vault");
    await removeVault("fixture-pointer-vault", home);
    reg = await loadRegistry(home);
    expect(reg.vaults).toHaveLength(1);
    expect(reg.activeVaultId).toBe("fixture-tts-vault");
    // vault folder untouched by remove
    expect(existsSync(join(second, "_brain/config.json"))).toBe(true);
  });

  test("A-03.7: a full write lifecycle never touches files outside _brain/", async () => {
    const { vaultPath, home } = tempVaultFrom("tts-vault");
    const v = await Vault.open(vaultPath, { home });
    const outside = new Map<string, { size: number; mtimeMs: number }>();
    const walk = (d: string) => {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        const p = join(d, e.name);
        if (e.isDirectory()) { if (e.name !== "_brain") walk(p); }
        else { const s = statSync(p); outside.set(p, { size: s.size, mtimeMs: s.mtimeMs }); }
      }
    };
    walk(vaultPath);
    const m = await remember(v, "Writes stay inside the brain.", { topics: ["safety"], source: "cli" });
    const { forget } = await import("../memory/forget");
    await forget(v, m.id);
    await doctor(v, true);
    for (const [p, before] of outside) {
      const s = statSync(p);
      expect({ size: s.size, mtimeMs: s.mtimeMs }, p).toEqual(before);
    }
    v.close();
  });

  test("graph snapshot: nodes, hub, ghosts, memory edges, dept palette", async () => {
    const { vaultPath, home } = tempVaultFrom("tts-vault");
    const v = await Vault.open(vaultPath, { home });
    await remember(v, "A memory node for the graph.", { topics: ["tts"], source: "cli" });
    const g = buildGraph(v);
    expect(g.n).toBe(g.tail.paths.length);
    const hubPath = g.tail.paths[g.tail.hub];
    expect(hubPath).toBe("CLAUDE.md");                       // hubNote auto (D: CLAUDE.md first)
    expect(g.type[g.tail.hub]).toBe(3);
    const memIdx = g.tail.paths.findIndex(p => p.startsWith("_brain/memories/"));
    expect(memIdx).toBeGreaterThanOrEqual(0);
    expect(g.type[memIdx]).toBe(1);
    // memory -> topic owner (Tools.md) catalogue edge, kind 1
    const toolsIdx = g.tail.paths.indexOf("Tools.md");
    let found = false;
    for (let i = 0; i < g.edges.length; i += 3)
      if (g.edges[i] === memIdx && g.edges[i + 1] === toolsIdx && g.edges[i + 2] === 1) found = true;
    expect(found).toBe(true);
    expect(g.tail.depts.length).toBeGreaterThan(0);
    expect(g.tail.depts[0].color).toMatch(/^#/);
    v.close();
  });
});
