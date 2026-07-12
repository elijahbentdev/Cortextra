import { test, expect, describe, beforeEach } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeFileAtomic, journaled, replayJournal, journalFilePath,
         type Journal, type BrainIO } from "../memory/atomic";

// A tiny on-disk brain the replay matrix drives: index.md + notes dir + trash dir.
function makeBrain() {
  const dir = mkdtempSync(join(tmpdir(), "cortextra-atomic-"));
  mkdirSync(join(dir, "memories"), { recursive: true });
  mkdirSync(join(dir, ".trash"), { recursive: true });
  writeFileSync(join(dir, "index.md"), "# Brain catalogue\n");
  const io: BrainIO = {
    noteExists: async (p) => existsSync(join(dir, p)),
    trashExists: async (p) => existsSync(join(dir, p)),
    catalogueHasLine: async (line) =>
      readFileSync(join(dir, "index.md"), "utf8").split("\n").includes(line),
    ensureCatalogueLine: async (line) => {
      const t = readFileSync(join(dir, "index.md"), "utf8");
      if (!t.split("\n").includes(line))
        await writeFileAtomic(join(dir, "index.md"), t.trimEnd() + "\n" + line + "\n");
    },
    removeCatalogueLine: async (line) => {
      const t = readFileSync(join(dir, "index.md"), "utf8");
      await writeFileAtomic(join(dir, "index.md"),
        t.split("\n").filter(l => l !== line).join("\n"));
    },
    replaceCatalogueLine: async (o, n) => {
      const t = readFileSync(join(dir, "index.md"), "utf8");
      await writeFileAtomic(join(dir, "index.md"), t.replace(o, n));
    },
  };
  return { dir, io };
}

const LINE = "- M-1a | k | text | [[memories/M-1a]]";

describe("journaled + replayJournal: the crash matrix (A-02.1)", () => {
  let brain: ReturnType<typeof makeBrain>;
  beforeEach(() => { brain = makeBrain(); });

  const rememberIntent: Journal = { op: "remember", id: "M-1a",
    notePath: "memories/M-1a.md", line: LINE };

  test("remember crash after journal, before note: line removed on replay", async () => {
    writeFileSync(journalFilePath(brain.dir), JSON.stringify(rememberIntent));
    await replayJournal(brain.dir, brain.io);
    expect(existsSync(join(brain.dir, "memories/M-1a.md"))).toBe(false);
    expect(readFileSync(join(brain.dir, "index.md"), "utf8")).not.toContain(LINE);
    expect(existsSync(journalFilePath(brain.dir))).toBe(false);
  });

  test("remember crash after note, before line: line completed forward", async () => {
    writeFileSync(join(brain.dir, "memories/M-1a.md"), "note body");
    writeFileSync(journalFilePath(brain.dir), JSON.stringify(rememberIntent));
    await replayJournal(brain.dir, brain.io);
    expect(readFileSync(join(brain.dir, "index.md"), "utf8")).toContain(LINE);
  });

  test("remember completes normally: journal gone, both artifacts present", async () => {
    await journaled(brain.dir, rememberIntent, [
      async () => writeFileSync(join(brain.dir, "memories/M-1a.md"), "body"),
      () => brain.io.ensureCatalogueLine(LINE),
    ]);
    expect(existsSync(join(brain.dir, "memories/M-1a.md"))).toBe(true);
    expect(readFileSync(join(brain.dir, "index.md"), "utf8")).toContain(LINE);
    expect(existsSync(journalFilePath(brain.dir))).toBe(false);
  });

  const forgetIntent: Journal = { op: "forget", id: "M-1a",
    notePath: "memories/M-1a.md", trashPath: ".trash/x__M-1a.md", line: LINE };

  test("forget crash before move: rolls back (line stays, note stays)", async () => {
    writeFileSync(join(brain.dir, "memories/M-1a.md"), "body");
    await brain.io.ensureCatalogueLine(LINE);
    writeFileSync(journalFilePath(brain.dir), JSON.stringify(forgetIntent));
    await replayJournal(brain.dir, brain.io);
    expect(readFileSync(join(brain.dir, "index.md"), "utf8")).toContain(LINE);
    expect(existsSync(join(brain.dir, "memories/M-1a.md"))).toBe(true);
  });

  test("forget crash after move, before line removal: completes forward", async () => {
    writeFileSync(join(brain.dir, ".trash/x__M-1a.md"), "body");
    await brain.io.ensureCatalogueLine(LINE);
    writeFileSync(journalFilePath(brain.dir), JSON.stringify(forgetIntent));
    await replayJournal(brain.dir, brain.io);
    expect(readFileSync(join(brain.dir, "index.md"), "utf8")).not.toContain(LINE);
  });

  const OLD = "- M-1a | k | old | [[memories/M-1a]]";
  const NEW = "- M-1a | k | new | [[memories/M-1a]]";
  const editIntent: Journal = { op: "edit", id: "M-1a",
    notePath: "memories/M-1a.md", oldLine: OLD, newLine: NEW };

  test("edit crash before line replace: finishes forward", async () => {
    await brain.io.ensureCatalogueLine(OLD);
    writeFileSync(journalFilePath(brain.dir), JSON.stringify(editIntent));
    await replayJournal(brain.dir, brain.io);
    const text = readFileSync(join(brain.dir, "index.md"), "utf8");
    expect(text).toContain(NEW);
    expect(text).not.toContain(OLD);
  });

  test("edit crash after line replace: replay is a no-op", async () => {
    await brain.io.ensureCatalogueLine(NEW);
    writeFileSync(journalFilePath(brain.dir), JSON.stringify(editIntent));
    await replayJournal(brain.dir, brain.io);
    const text = readFileSync(join(brain.dir, "index.md"), "utf8");
    expect(text.split("\n").filter(l => l === NEW)).toHaveLength(1);
  });

  test("no journal: replay returns null and touches nothing", async () => {
    expect(await replayJournal(brain.dir, brain.io)).toBeNull();
  });

  test("writeFileAtomic replaces content, never leaves temp files", async () => {
    const p = join(brain.dir, "index.md");
    await writeFileAtomic(p, "next");
    expect(readFileSync(p, "utf8")).toBe("next");
    const leftovers = (await import("node:fs")).readdirSync(brain.dir)
      .filter(f => f.includes(".tmp-"));
    expect(leftovers).toHaveLength(0);
    rmSync(brain.dir, { recursive: true, force: true });
  });
});
