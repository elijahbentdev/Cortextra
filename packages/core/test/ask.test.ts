import { test, expect, describe } from "bun:test";
import { buildAsk } from "../engine/ask";

describe("buildAsk R-01.19..R-01.21", () => {
  test("template exact, no pointer", () => {
    const p = buildAsk("which tts voice do we use",
      { path: "Tools.md", startLine: 3, endLine: 6, text: "Voice: William (AU English)" },
      undefined);
    expect(p).toBe(
      "which tts voice do we use\n\n" +
      "EVIDENCE (from Tools.md, lines 3-6):\n" +
      '"""\nVoice: William (AU English)\n"""\n\n' +
      "Answer using only the evidence above. Quote the exact line that answers and name\n" +
      "the source file. If the evidence does not answer the question, say exactly that.");
  });

  test("via pointer note included", () => {
    const p = buildAsk("q", { path: "Strategy.md", startLine: 4, endLine: 8, text: "t" },
      { from: "CLAUDE.md" });
    expect(p).toContain("EVIDENCE (from Strategy.md, lines 4-8, via pointer from CLAUDE.md):");
  });

  test("9KB cap truncates at a line boundary with the visible marker (R-01.20)", () => {
    const line = "a".repeat(100);
    const text = Array.from({ length: 200 }, () => line).join("\n");   // ~20KB
    const p = buildAsk("q", { path: "x.md", startLine: 1, endLine: 200, text }, undefined, 9216);
    expect(p).toContain("[... evidence truncated at 9KB]");
    const body = p.split('"""')[1];
    const kept = body.slice(0, body.indexOf("[... evidence"));
    expect(Buffer.byteLength(kept, "utf8")).toBeLessThanOrEqual(9216 + 1);
    // every kept line is intact (no mid-line cut)
    for (const l of kept.trim().split("\n")) expect(l).toBe(line);
  });

  test("under-cap evidence is untouched", () => {
    const p = buildAsk("q", { path: "x.md", startLine: 1, endLine: 1, text: "short" }, undefined, 9216);
    expect(p).toContain('"""\nshort\n"""');
    expect(p).not.toContain("truncated");
  });
});
