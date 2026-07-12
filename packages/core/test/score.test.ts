import { test, expect, describe } from "bun:test";
import { score, type VaultIndex, type Signals } from "../engine/score";

const W: Signals = { catalogue: 3, name: 4, topic: 4, prefix: 1, heading: 2 };

function makeIx(over: Partial<VaultIndex> & { paths: Record<number, string>;
                                              mtimes?: Record<number, number> }): VaultIndex {
  return {
    catalogueTokens: new Map(), nameTokens: new Map(), headingTokens: new Map(),
    topics: new Map(),
    namePrefixLookup: () => [],
    path: (id) => over.paths[id] ?? `f${id}.md`,
    mtime: (id) => over.mtimes?.[id] ?? 0,
    isExcluded: () => false,
    ...over,
  };
}

describe("score() R-01.7..R-01.11", () => {
  test("hand-computed totals per signal", () => {
    const ix = makeIx({
      paths: { 1: "Tools.md", 2: "Voice.md" },
      catalogueTokens: new Map([["tts", [1]]]),
      nameTokens: new Map([["voice", [2]], ["tools", [1]]]),
      headingTokens: new Map([["tts", [1]], ["voice", [1]]]),
      topics: new Map([["tts", 1]]),
      namePrefixLookup: (p) => (p === "voi" ? [2] : p === "voice" ? [2] : []),
    });
    const rows = score(["tts", "voice"], ix, W);
    const tools = rows.find(r => r.path === "Tools.md")!;
    // tts: catalogue 3 + topic 4 + heading 2 = 9; voice: heading 2 -> total 11
    expect(tools.score).toBe(11);
    expect(tools.signals).toEqual({ catalogue: 3, name: 0, topic: 4, prefix: 0, heading: 4 });
    expect(tools.distinct).toBe(2);
    const voice = rows.find(r => r.path === "Voice.md")!;
    // voice: name 4 + prefix 1 = 5
    expect(voice.score).toBe(5);
    expect(voice.signals).toEqual({ catalogue: 0, name: 4, topic: 0, prefix: 1, heading: 0 });
  });

  test("one never matches done (R-01.5 at scoring level)", () => {
    const ix = makeIx({
      paths: { 1: "Done.md" },
      nameTokens: new Map([["done", [1]]]),
    });
    expect(score(["one"], ix, W)).toHaveLength(0);
  });

  test("prefix signal requires length >= 3", () => {
    const calls: string[] = [];
    const ix = makeIx({
      paths: { 1: "ab-note.md" },
      namePrefixLookup: (p) => { calls.push(p); return [1]; },
    });
    score(["ab"], ix, W);
    expect(calls).toEqual([]);
    score(["abc"], ix, W);
    expect(calls).toEqual(["abc"]);
  });

  test("excluded files never score", () => {
    const ix = makeIx({
      paths: { 1: "conflicted.md" },
      nameTokens: new Map([["tts", [1]]]),
      isExcluded: () => true,
    });
    expect(score(["tts"], ix, W)).toHaveLength(0);
  });

  test("tie-break ladder: distinct, name subtotal, depth, mtime, path (R-01.9)", () => {
    // equal score 6: id1 via one keyword (catalogue 3 + catalogue 3 impossible;
    // use heading 2 x3 keywords vs catalogue 3 + heading 2 + prefix 1)
    const ix = makeIx({
      paths: { 1: "a/b/deep.md", 2: "shallow.md", 3: "also.md", 4: "zz.md" },
      mtimes: { 3: 100, 4: 50 },
      headingTokens: new Map([["k1", [1, 2]], ["k2", [1, 2]], ["k3", [1]]]),
      catalogueTokens: new Map([["k3", [2]]]),                 // 2: heading2+heading2+cat3 = 7
    });
    // id1: k1,k2,k3 headings = 6, distinct 3; id2: k1,k2 headings + k3 catalogue = 7 distinct 3
    const rows = score(["k1", "k2", "k3"], ix, W);
    expect(rows[0].path).toBe("shallow.md");                   // higher score wins outright

    // pure depth tie-break: same signals, different depth
    const ix2 = makeIx({
      paths: { 1: "a/b/x.md", 2: "x.md" },
      headingTokens: new Map([["kw", [1, 2]]]),
    });
    const r2 = score(["kw"], ix2, W);
    expect(r2[0].path).toBe("x.md");                           // shallower first

    // mtime tie-break
    const ix3 = makeIx({
      paths: { 3: "also.md", 4: "zz.md" }, mtimes: { 3: 100, 4: 500 },
      headingTokens: new Map([["kw", [3, 4]]]),
    });
    expect(score(["kw"], ix3, W)[0].path).toBe("zz.md");       // more recent first

    // lexicographic last resort
    const ix4 = makeIx({
      paths: { 3: "bbb.md", 4: "aaa.md" },
      headingTokens: new Map([["kw", [3, 4]]]),
    });
    expect(score(["kw"], ix4, W)[0].path).toBe("aaa.md");
  });

  test("name subtotal breaks distinct ties", () => {
    const ix = makeIx({
      paths: { 1: "byname.md", 2: "bytopic.md" },
      nameTokens: new Map([["kw", [1]]]),
      topics: new Map([["kw", 2]]),
    });
    const rows = score(["kw"], ix, W);   // both score 4, distinct 1
    expect(rows[0].path).toBe("byname.md");
  });
});
