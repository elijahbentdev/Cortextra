import { test, expect, describe } from "bun:test";
import { sliceOf, type Heading } from "../engine/slice";
import { tokenize } from "../engine/words";

const CFG = { sectionLines: 26, fallbackBefore: 10, fallbackAfter: 16 };

const mk = (text: string) => {
  const lines = text.split("\n");
  const headings: Heading[] = [];
  lines.forEach((l, i) => {
    const m = /^(#{1,6})\s+(.+?)\s*$/.exec(l);
    if (m) headings.push({ level: m[1].length, line: i + 1, text: m[2], tokens: tokenize(m[2]) });
  });
  return { lines, headings };
};

describe("sliceOf R-01.13..R-01.15", () => {
  test("heading match wins and stops before next same-or-higher heading", () => {
    const { lines, headings } = mk([
      "# Tools", "",
      "## TTS", "Voice: William (AU English)", "Fallback: Karen", "",
      "## Hotkeys", "F13",
    ].join("\n"));
    const s = sliceOf(lines, headings, 0, ["tts"], CFG);
    expect(s.heading).toBe("TTS");
    expect(s.startLine).toBe(3);
    expect(s.endLine).toBe(6);           // line before "## Hotkeys"
    expect(s.text).toContain("Voice: William (AU English)");
    expect(s.text).not.toContain("F13");
  });

  test("deeper subheadings stay inside the slice", () => {
    const { lines, headings } = mk([
      "## Target kw", "a", "### sub", "b", "## Next", "c",
    ].join("\n"));
    const s = sliceOf(lines, headings, 0, ["kw"], CFG);
    expect(s.startLine).toBe(1);
    expect(s.endLine).toBe(4);           // includes ### sub, stops before ## Next
  });

  test("section capped at 26 lines", () => {
    const body = ["## Cap kw", ...Array.from({ length: 60 }, (_, i) => `line ${i}`)].join("\n");
    const { lines, headings } = mk(body);
    const s = sliceOf(lines, headings, 0, ["cap"], CFG);
    expect(s.endLine - s.startLine + 1).toBe(26);
  });

  test("densest-line fallback -10/+16, clamped at file edges", () => {
    const rows = Array.from({ length: 40 }, (_, i) => `filler ${i}`);
    rows[4] = "needle needle needle";                       // early: clamps at 1
    const { lines } = mk(rows.join("\n"));
    const s = sliceOf(lines, [], 0, ["needle"], CFG);
    expect(s.heading).toBeUndefined();
    expect(s.startLine).toBe(1);                            // 5 - 10 clamps
    expect(s.endLine).toBe(21);                             // 5 + 16
  });

  test("fallback ties break to the first densest line", () => {
    const rows = ["x", "needle", "y", "needle", "z"];
    const s = sliceOf(rows, [], 0, ["needle"], { ...CFG, fallbackBefore: 0, fallbackAfter: 0 });
    expect(s.startLine).toBe(2);
    expect(s.endLine).toBe(2);
  });

  test("frontmatter lines are excluded from densest-line search", () => {
    const rows = ["---", "title: needle needle", "---", "body", "needle here"];
    const s = sliceOf(rows, [], 3, ["needle"], { ...CFG, fallbackBefore: 0, fallbackAfter: 0 });
    expect(s.startLine).toBe(5);
  });

  test("one/Done safety inside line matching", () => {
    const rows = ["Done and done again", "the one line"];
    const s = sliceOf(rows, [], 0, ["one"], { ...CFG, fallbackBefore: 0, fallbackAfter: 0 });
    expect(s.startLine).toBe(2);
  });
});
