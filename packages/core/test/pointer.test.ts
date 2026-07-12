import { test, expect, describe } from "bun:test";
import { detectPointer, landIn } from "../engine/pointer";
import { tokenize } from "../engine/words";
import type { Heading } from "../engine/slice";

const CFG = { proseThreshold: 160 };
const resolveTo = (map: Record<string, string | null>) =>
  (link: string) => map[link] ?? null;
const noIndexy = () => false;

describe("detectPointer R-01.16", () => {
  test("short prose + resolvable wikilink = pointer", () => {
    const p = detectPointer("## Strategy\nthe strategy lives in [[Strategy]]", "CLAUDE.md",
      CFG, resolveTo({ Strategy: "Strategy.md" }), noIndexy);
    expect(p).toEqual({ rawLink: "[[Strategy]]", target: "Strategy.md", heading: undefined });
  });

  test("long prose is not a pointer even with links", () => {
    const prose = "x".repeat(200) + " [[Strategy]]";
    expect(detectPointer(prose, "a.md", CFG, resolveTo({ Strategy: "Strategy.md" }), noIndexy))
      .toBeNull();
  });

  test("headings do not count as prose", () => {
    const p = detectPointer("## A heading line\n[[Strategy]]", "a.md",
      CFG, resolveTo({ Strategy: "Strategy.md" }), noIndexy);
    expect(p).not.toBeNull();
  });

  test("dangling links are skipped", () => {
    expect(detectPointer("see [[Ghost]]", "a.md", CFG, resolveTo({}), noIndexy)).toBeNull();
  });

  test("index-like targets are skipped: basename set, _brain/index.md, isIndexLike", () => {
    expect(detectPointer("see [[Home]]", "a.md", CFG,
      resolveTo({ Home: "Home.md" }), noIndexy)).toBeNull();
    expect(detectPointer("see [[brain index|the index]]", "a.md", CFG,
      resolveTo({ "brain index": "_brain/index.md" }), noIndexy)).toBeNull();
    expect(detectPointer("see [[Hub]]", "a.md", CFG,
      resolveTo({ Hub: "Hub.md" }), () => true)).toBeNull();
    // and the skip moves on to the next qualifying link
    const p = detectPointer("see [[Home]] then [[Real]]", "a.md", CFG,
      resolveTo({ Home: "Home.md", Real: "Real.md" }), noIndexy);
    expect(p?.target).toBe("Real.md");
  });

  test("#Heading carries through; |label form resolves on target", () => {
    const p = detectPointer("go [[Strategy#Positioning|the plan]]", "a.md",
      CFG, resolveTo({ Strategy: "Strategy.md" }), noIndexy);
    expect(p?.target).toBe("Strategy.md");
    expect(p?.heading).toBe("Positioning");
  });

  test("markdown .md links qualify", () => {
    const p = detectPointer("see [plan](./Strategy.md)", "a.md",
      CFG, resolveTo({ "./Strategy.md": "Strategy.md" }), noIndexy);
    expect(p?.target).toBe("Strategy.md");
  });
});

const H = (level: number, line: number, text: string): Heading =>
  ({ level, line, text, tokens: tokenize(text) });

describe("landIn R-01.17", () => {
  const headings = [H(1, 1, "Strategy"), H(2, 4, "Strategy details"), H(2, 9, "Positioning")];

  test("H1 is banned as a landing spot", () => {
    const land = landIn(headings, ["strategy"]);
    expect(land?.text).toBe("Strategy details");
  });

  test("explicit #Heading wins when present", () => {
    expect(landIn(headings, ["strategy"], "Positioning")?.text).toBe("Positioning");
  });

  test("keyword overlap picks best, else first eligible", () => {
    expect(landIn(headings, ["positioning"])?.text).toBe("Positioning");
    expect(landIn(headings, ["zzz"])?.text).toBe("Strategy details");
  });

  test("no eligible headings -> undefined", () => {
    expect(landIn([H(1, 1, "Only title")], ["x"])).toBeUndefined();
  });
});
