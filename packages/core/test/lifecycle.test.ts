import { test, expect, describe } from "bun:test";
import { join } from "node:path";
import { existsSync, writeFileSync, appendFileSync } from "node:fs";
import { Vault } from "../vault/vault";
import { initBrain } from "../vault/init";
import { remember } from "../memory/remember";
import { forget, purge, pin, memoryCreatedAt, staleMemories } from "../memory/forget";
import { doctor } from "../memory/doctor";
import { emptyTempVault } from "./helpers";
import { writeFileAtomic } from "../memory/atomic";

const DAY = 86_400_000;

async function freshVault() {
  const { vaultPath, home } = emptyTempVault();
  await writeFileAtomic(join(vaultPath, "Filler.md"), "# Filler\n\nNothing relevant here.\n");
  await initBrain(vaultPath, { name: "LifecycleTest" });
  const v = await Vault.open(vaultPath, { home });
  return { v, vaultPath, home };
}

// Plant a memory whose id stamp is years in the past (staleness reads the id,
// not the file mtime), then reopen so the catalogue picks it up.
const OLD_ID = "M-20200101-000000-old-fact";
async function plantOldMemory(vaultPath: string, home: string): Promise<Vault> {
  const notePath = `_brain/memories/${OLD_ID}.md`;
  writeFileSync(join(vaultPath, notePath), [
    "---", `id: ${OLD_ID}`, "topics: [old]",
    "created: 2020-01-01T00:00:00.000Z", "source: cli", "---",
    "# Old fact", "", "This fact is ancient.", "",
  ].join("\n"));
  appendFileSync(join(vaultPath, "_brain/index.md"),
    `- ${OLD_ID} | old, fact | This fact is ancient. | [[_brain/memories/${OLD_ID}]]\n`);
  return Vault.open(vaultPath, { home });
}

describe("memory lifecycle settings", () => {
  test("defaults: stale detection ships disabled, retention 30 days", async () => {
    const { v } = await freshVault();
    expect(v.cfg.memories.stale).toEqual({ enabled: false, afterDays: 180, action: "flag" });
    expect(v.cfg.trash.retentionDays).toBe(30);
    v.close();
  });

  test("retentionDays 0 keeps trash forever; explicit 'empty now' still works", async () => {
    const { v, vaultPath } = await freshVault();
    const m = await remember(v, "Disposable fact.", { topics: [], source: "cli" });
    const { trashPath } = await forget(v, m.id);
    expect(existsSync(join(vaultPath, trashPath))).toBe(true);

    v.cfg.trash.retentionDays = 0;
    expect(await purge(v)).toEqual([]);                    // config path: never purge
    const findings = await doctor(v, true);
    expect(findings.find(f => f.code === "TRASH_EXPIRED")).toBeUndefined();
    expect(existsSync(join(vaultPath, trashPath))).toBe(true);

    expect((await purge(v, 0)).length).toBe(1);            // explicit arg: purge now
    expect(existsSync(join(vaultPath, trashPath))).toBe(false);
    v.close();
  });

  test("memoryCreatedAt reads the UTC stamp from the id", async () => {
    const { v } = await freshVault();
    const m = await remember(v, "Fresh fact.", { topics: [], source: "cli" });
    const at = memoryCreatedAt(m.id)!;
    expect(Math.abs(at.getTime() - Date.now())).toBeLessThan(60_000);
    expect(memoryCreatedAt("P-some-pin")).toBeNull();
    v.close();
  });

  test("staleMemories: opt-in, age-based, pins exempt", async () => {
    const { v } = await freshVault();
    const m = await remember(v, "Ages like milk.", { topics: [], source: "cli" });
    await pin(v, "Filler.md", "pinned filler");

    expect(staleMemories(v)).toEqual([]);                  // disabled by default
    v.cfg.memories.stale = { enabled: true, afterDays: 180, action: "flag" };
    expect(staleMemories(v)).toEqual([]);                  // too new
    const future = Date.now() + 181 * DAY;
    const stale = staleMemories(v, future);
    expect(stale.map(e => e.id)).toEqual([m.id]);          // pin not included
    expect(staleMemories(v, Date.now() + 100 * DAY)).toEqual([]);
    v.close();
  });

  test("doctor: 'flag' reports without touching; 'trash' moves to trash on fix", async () => {
    const { v: v0, vaultPath, home } = await freshVault();
    v0.close();
    const v = await plantOldMemory(vaultPath, home);
    const notePath = join(vaultPath, `_brain/memories/${OLD_ID}.md`);

    v.cfg.memories.stale = { enabled: true, afterDays: 180, action: "flag" };
    let findings = await doctor(v, true);
    const flagged = findings.find(f => f.code === "STALE_MEMORY")!;
    expect(flagged.severity).toBe("info");
    expect(flagged.detail).toContain(OLD_ID);
    expect(existsSync(notePath)).toBe(true);               // flag never touches files

    v.cfg.memories.stale = { enabled: true, afterDays: 180, action: "trash" };
    findings = await doctor(v, true);
    expect(findings.find(f => f.code === "STALE_MEMORY")!.detail).toContain("[fixed]");
    expect(existsSync(notePath)).toBe(false);
    const trash = await v.listDir("_brain/.trash");
    expect(trash.some(n => n.endsWith(`__${OLD_ID}.md`))).toBe(true);  // restorable
    // and the follow-up doctor run is clean for this check (idempotent)
    expect((await doctor(v, false)).find(f => f.code === "STALE_MEMORY")).toBeUndefined();
    v.close();
  });
});
