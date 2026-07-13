import { test, expect, describe } from "bun:test";
import { join } from "node:path";
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { Vault } from "../vault/vault";
import { doctor } from "../memory/doctor";
import { tempVaultFrom } from "./helpers";

function snapshot(dir: string): Map<string, number> {
  const out = new Map<string, number>();
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out.set(p, statSync(p).size);
    }
  };
  walk(dir);
  return out;
}

describe("doctor (R-02.13/14, A-02.5)", () => {
  test("read-only run finds every seeded defect and changes zero bytes", async () => {
    const { vaultPath, home } = tempVaultFrom("corrupt-brain");
    const v = await Vault.open(vaultPath, { home });
    const before = snapshot(vaultPath);
    const findings = await doctor(v, false);
    const after = snapshot(vaultPath);
    expect([...after.entries()]).toEqual([...before.entries()]);
    const codes = new Set(findings.map(f => f.code));
    expect(codes).toEqual(new Set([
      "ORPHAN_NOTE", "DEAD_LINE", "MALFORMED_LINE",
      "TOPIC_TARGET_MISSING", "DUPLICATE_ID", "SYNC_CONFLICT", "TRASH_EXPIRED",
    ]));
    v.close();
  });

  test("journal check: a pending journal is reported and replayed", async () => {
    const { vaultPath, home } = tempVaultFrom("corrupt-brain");
    const v = await Vault.open(vaultPath, { home });
    const line = "- M-20260101-000009-late | late | A journaled memory | [[_brain/memories/M-20260101-000009-late]]";
    writeFileSync(join(vaultPath, "_brain/memories/M-20260101-000009-late.md"),
      "---\nid: M-20260101-000009-late\ntopics: [late]\ncreated: 2026-01-01T00:00:09.000Z\nsource: cli\n---\n# Late\n\nBody.\n");
    writeFileSync(join(vaultPath, "_brain/.journal"),
      JSON.stringify({ op: "remember", id: "M-20260101-000009-late",
        notePath: "_brain/memories/M-20260101-000009-late.md", line }));
    const findings = await doctor(v, true);
    expect(findings.find(f => f.code === "JOURNAL_PENDING")).toBeDefined();
    expect(readFileSync(join(vaultPath, "_brain/index.md"), "utf8")).toContain(line);
    v.close();
  });

  test("--fix repairs all 8 classes; second run is a no-op", async () => {
    const { vaultPath, home } = tempVaultFrom("corrupt-brain");
    const v = await Vault.open(vaultPath, { home });
    await doctor(v, true);

    const index = readFileSync(join(vaultPath, "_brain/index.md"), "utf8");
    // orphan regained a line
    expect(index).toContain("M-20260101-000005-orphan");
    // dead line with trash copy was restored
    expect(existsSync(join(vaultPath, "_brain/memories/M-20260101-000002-dead.md"))).toBe(true);
    // dead line without trash went to quarantine, not dropped
    expect(index.toLowerCase()).toContain("## quarantined");
    expect(index).toContain("M-20260101-000004-gone");
    // malformed line quarantined
    const lines = index.split("\n");
    const qAt = lines.findIndex(l => l.trim().toLowerCase() === "## quarantined");
    expect(lines.slice(qAt).join("\n")).toContain("M-bad broken line without pipes");
    // topics: ghost disabled, ok kept
    const topics = JSON.parse(readFileSync(join(vaultPath, "_brain/topics.json"), "utf8"));
    expect(topics.topics.ghost).toBeUndefined();
    expect(topics.disabled.ghost).toBe("Missing.md");
    expect(topics.topics.ok).toBe("Real.md");
    // duplicate id: exactly one line still carries the old id, one renamed
    const dupLines = lines.filter(l => l.includes("M-20260101-000003-dup |"));
    expect(dupLines).toHaveLength(1);
    expect(index).toContain("M-20260101-000003-dup-2");
    // expired trash purged, fresh trash was consumed by the restore
    expect(readdirSync(join(vaultPath, "_brain/.trash"))).toHaveLength(0);

    // idempotence: second run only reports the (unfixable) sync conflict
    const again = await doctor(v, true);
    const remaining = again.filter(f => f.code !== "SYNC_CONFLICT");
    expect(remaining).toHaveLength(0);
    v.close();
  });

  test("--fix stays idempotent on a CRLF vault (Windows/Obsidian, autocrlf checkout)", async () => {
    const { vaultPath, home } = tempVaultFrom("corrupt-brain");
    // Emulate a CRLF working tree: rewrite every fixture file's LF to CRLF.
    const toCrlf = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, e.name);
        if (e.isDirectory()) { toCrlf(p); continue; }
        writeFileSync(p, readFileSync(p, "utf8").replace(/\r\n/g, "\n").replace(/\n/g, "\r\n"));
      }
    };
    toCrlf(vaultPath);
    const v = await Vault.open(vaultPath, { home });
    await doctor(v, true);
    const again = await doctor(v, true);
    expect(again.filter(f => f.code !== "SYNC_CONFLICT")).toHaveLength(0);
    v.close();
  });

  test("sync conflicts are reported with both mtimes, never auto-picked", async () => {
    const { vaultPath, home } = tempVaultFrom("corrupt-brain");
    const v = await Vault.open(vaultPath, { home });
    const findings = await doctor(v, false);
    const conflict = findings.find(f => f.code === "SYNC_CONFLICT")!;
    expect(conflict.severity).toBe("warn");
    expect(conflict.fix).toBeUndefined();
    expect(conflict.detail).toContain("conflicted copy");
    expect(conflict.detail).toContain("pick one manually");
    v.close();
  });
});
