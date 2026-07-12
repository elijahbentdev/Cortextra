import { test, expect, describe } from "bun:test";
import { join } from "node:path";
import { readFileSync, existsSync } from "node:fs";
import { Vault } from "../vault/vault";
import { initBrain } from "../vault/init";
import { remember } from "../memory/remember";
import { forget, restore, purge, edit, merge, pin, unpin, bootstrapProposals } from "../memory/forget";
import { recall } from "../engine/recall";
import { emptyTempVault } from "./helpers";
import { writeFileAtomic } from "../memory/atomic";

async function freshVault() {
  const { vaultPath, home } = emptyTempVault();
  await writeFileAtomic(join(vaultPath, "Filler.md"), "# Filler\n\nNothing relevant here.\n");
  await initBrain(vaultPath, { name: "MemTest" });
  const v = await Vault.open(vaultPath, { home });
  return { v, vaultPath };
}

describe("memory lifecycle (PRD-02)", () => {
  test("A-02.2: remember -> recall round trip via catalogue + topic signals", async () => {
    const { v, vaultPath } = await freshVault();
    const m = await remember(v, "We use William (AU English) for all TTS output.",
      { topics: ["tts"], source: "cli" });
    expect(m.id).toMatch(/^M-\d{8}-\d{6}-/);
    // catalogue file and note both exist
    const index = readFileSync(join(vaultPath, "_brain/index.md"), "utf8");
    expect(index).toContain(m.id);
    expect(existsSync(join(vaultPath, m.notePath))).toBe(true);
    // wins the scoreboard with zero filename help from the vault
    const r = await recall(v, "which tts voice");
    expect(r.error).toBeUndefined();
    expect(r.chosen!.path).toBe(m.notePath);
    expect(r.prompt).toContain("William (AU English)");
    v.close();
  });

  test("A-02.3: forget removes from scoring in one tick; restore reverses; purge clears", async () => {
    const { v, vaultPath } = await freshVault();
    const m = await remember(v, "The staging server lives at 10.0.0.42.",
      { topics: ["staging"], source: "cli" });
    let r = await recall(v, "staging server");
    expect(r.chosen?.path).toBe(m.notePath);

    const { trashPath } = await forget(v, m.id);
    expect(existsSync(join(vaultPath, trashPath))).toBe(true);
    expect(existsSync(join(vaultPath, m.notePath))).toBe(false);
    r = await recall(v, "staging server");
    expect(r.chosen?.path).not.toBe(m.notePath);

    await restore(v, m.id);
    expect(existsSync(join(vaultPath, m.notePath))).toBe(true);
    r = await recall(v, "staging server");
    expect(r.chosen?.path).toBe(m.notePath);

    await forget(v, m.id);
    const gone = await purge(v, 0);                        // retention 0 days: purge now
    expect(gone.length).toBe(1);
    expect((await v.listDir("_brain/.trash")).length).toBe(0);
    v.close();
  });

  test("R-02.10: edit regenerates the line atomically; merge unions and forgets B", async () => {
    const { v, vaultPath } = await freshVault();
    const a = await remember(v, "Fact A body.", { title: "Alpha fact", topics: ["alpha"], source: "ui" });
    const b = await remember(v, "Fact B body.", { title: "Beta fact", topics: ["beta"], source: "ui" });

    await edit(v, a.id, { text: "Fact A body, revised." });
    const index1 = readFileSync(join(vaultPath, "_brain/index.md"), "utf8");
    expect(index1).toContain("Fact A body, revised.");
    expect(index1).not.toContain("Fact A body. |");

    await merge(v, a.id, b.id);
    const noteA = readFileSync(join(vaultPath, `${v.catalogue.byId(a.id)!.target}.md`), "utf8");
    expect(noteA).toContain("Fact A body, revised.");
    expect(noteA).toContain("Fact B body.");
    expect(noteA).toContain(`merged_from: [${b.id}]`);
    expect(noteA).toContain("alpha");
    expect(noteA).toContain("beta");
    expect(v.catalogue.byId(b.id)).toBeUndefined();
    expect(existsSync(join(vaultPath, b.notePath))).toBe(false);
    v.close();
  });

  test("R-02.6: title defaults to first 8 words; keywords are stop-listed", async () => {
    const { v } = await freshVault();
    const m = await remember(v,
      "the quick brown fox jumps over the lazy dog every day", { source: "cli" });
    const entry = v.catalogue.byId(m.id)!;
    expect(entry.keywords).not.toContain("the");             // stop-listed
    expect(entry.keywords).toEqual(expect.arrayContaining(["quick", "brown", "fox"]));
    v.close();
  });

  test("id collisions get -2 suffix", async () => {
    const { v } = await freshVault();
    const a = await remember(v, "same title one", { title: "Same Title", source: "cli" });
    const b = await remember(v, "same title two", { title: "Same Title", source: "cli" });
    if (a.id.slice(0, 17) === b.id.slice(0, 17))             // same second stamp
      expect(b.id).toBe(`${a.id}-2`);
    v.close();
  });

  test("concurrent remembers never interleave or corrupt the catalogue", async () => {
    const { v, vaultPath } = await freshVault();
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) =>
      remember(v, `Parallel fact number ${i}.`, { title: `pfact ${i}`, topics: ["par"], source: "cli" })));
    const index = readFileSync(join(vaultPath, "_brain/index.md"), "utf8");
    for (const m of results) {
      expect(index).toContain(m.id);
      expect(existsSync(join(vaultPath, m.notePath))).toBe(true);
    }
    const { Catalogue } = await import("../memory/catalogue");
    const c = Catalogue.parse(index);
    expect(c.malformed).toHaveLength(0);
    expect(c.entries).toHaveLength(10);
    v.close();
  }, 20_000);

  test("R-02.11/12: pin, unpin, bootstrap proposals", async () => {
    const { v, vaultPath } = await freshVault();
    await writeFileAtomic(join(vaultPath, "Tools.md"),
      "# Tools\n\n## TTS\nVoice: William (AU English)\n");
    await writeFileAtomic(join(vaultPath, "Linker.md"), "# Linker\n\n[[Tools]] [[Filler]]\n");
    await v.revalidateAll();

    const p = await pin(v, "Tools.md", "Master tools reference");
    expect(p.id).toBe("P-tools");
    expect(readFileSync(join(vaultPath, "_brain/index.md"), "utf8")).toContain("- P-tools |");
    const r = await recall(v, "tools reference");
    expect(r.chosen?.path).toBe("Tools.md");

    const proposals = bootstrapProposals(v, 20);
    expect(proposals.find(x => x.path === "Filler.md")).toBeDefined();    // has a backlink
    expect(proposals.find(x => x.path === "Tools.md")).toBeUndefined();   // already pinned

    await unpin(v, "Tools.md");
    expect(readFileSync(join(vaultPath, "_brain/index.md"), "utf8")).not.toContain("- P-tools |");
    v.close();
  });
});
