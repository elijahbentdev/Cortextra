import { test, expect, describe } from "bun:test";
import { scanMarkdown } from "../vault/scan";
import { makeExcluder } from "../vault/glob";
import { DEFAULT_EXCLUDE } from "../vault/config";

describe("scanMarkdown (R-03.4)", () => {
  test("frontmatter aliases, tags, fmEnd; headings with tokens and lines", () => {
    const body = [
      "---", "aliases: [Tool Chest, kit]", "tags: [ref/tools, daily]", "---",
      "# Tools", "",
      "## TTS", "Voice: William",
      "content #inline-tag and https://example.com/page plus [[Other]] [md](./x.md)",
    ].join("\n");
    const r = scanMarkdown("Ref/Tools.md", body, { size: 100, mtime: 5 });
    expect(r.fmEnd).toBe(4);
    expect(r.aliases).toEqual(["Tool Chest", "kit"]);
    expect(r.tags).toEqual(expect.arrayContaining(["ref", "tools", "daily", "inline-tag"]));
    expect(r.headings.map(h => h.text)).toEqual(["Tools", "TTS"]);
    expect(r.headings[1].line).toBe(7);
    expect(r.headings[1].tokens).toEqual(["tts"]);
    expect(r.linksOut).toEqual([
      { raw: "Other", line: 9, kind: "wiki", heading: undefined },
      { raw: "./x.md", line: 9, kind: "md" },
    ]);
    expect(r.domains).toEqual(["example.com"]);
    expect(r.dept).toBe("Ref");
    expect(r.nameTokens).toEqual(["tools"]);
  });

  test("malformed yaml: frontmatter skipped, scan never fails", () => {
    const body = "---\n: not yaml: [\n---\n# Title\nbody";
    const r = scanMarkdown("x.md", body, { size: 1, mtime: 1 });
    expect(r.aliases).toEqual([]);
    expect(r.headings.map(h => h.text)).toEqual(["Title"]);
  });

  test("wikilink heading + alias forms captured", () => {
    const r = scanMarkdown("x.md", "[[Target#Section|shown]] [[Plain]]", { size: 1, mtime: 1 });
    expect(r.linksOut[0]).toEqual({ raw: "Target", line: 1, kind: "wiki", heading: "Section" });
    expect(r.linksOut[1].raw).toBe("Plain");
  });

  test("flags: index-like basenames and #moc tag; memory + brain files", () => {
    expect(scanMarkdown("Home.md", "", { size: 0, mtime: 0 }).flags.isIndexLike).toBe(true);
    expect(scanMarkdown("Sub/readme.md", "", { size: 0, mtime: 0 }).flags.isIndexLike).toBe(true);
    expect(scanMarkdown("Hub.md", "body #moc tag", { size: 0, mtime: 0 }).flags.isIndexLike).toBe(true);
    const mem = scanMarkdown("_brain/memories/M-1a.md", "", { size: 0, mtime: 0 });
    expect(mem.flags.isMemory).toBe(true);
    expect(mem.flags.isBrainFile).toBe(true);
    expect(scanMarkdown("_brain/index.md", "", { size: 0, mtime: 0 }).flags.isMemory).toBe(false);
  });

  test("root files land in dept Root", () => {
    expect(scanMarkdown("Loose.md", "", { size: 0, mtime: 0 }).dept).toBe("Root");
  });
});

describe("exclusion globs (R-03.2)", () => {
  const ex = makeExcluder(DEFAULT_EXCLUDE);
  test("default excludes hit the right paths", () => {
    expect(ex.file(".obsidian/app.json")).toBe(true);
    expect(ex.file("_brain/.trash/2026__M-1.md")).toBe(true);
    expect(ex.file("_brain/.journal")).toBe(true);
    expect(ex.file("node_modules/x/y.js")).toBe(true);
    expect(ex.file(".git/HEAD")).toBe(true);
    expect(ex.file("Drawings/sketch.excalidraw.md")).toBe(true);
    expect(ex.file("Notes/keep.md")).toBe(false);
    expect(ex.file("_brain/index.md")).toBe(false);
    expect(ex.file("_brain/memories/M-1a.md")).toBe(false);
  });
  test("directory pruning", () => {
    expect(ex.dir(".git")).toBe(true);
    expect(ex.dir(".obsidian")).toBe(true);
    expect(ex.dir("_brain/.trash")).toBe(true);
    expect(ex.dir("_brain")).toBe(false);
    expect(ex.dir("Notes")).toBe(false);
  });
});
