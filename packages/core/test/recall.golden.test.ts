import { test, expect, describe } from "bun:test";
import { recall } from "../engine/recall";
import { openFixture } from "./helpers";

describe("recall on golden fixtures (A-01.1..A-01.5)", () => {
  test("A-01.1: which tts voice do we use", async () => {
    const v = await openFixture("tts-vault");
    const r = await recall(v, "which tts voice do we use");
    expect(r.error).toBeUndefined();
    expect(r.keywords).toEqual(["tts", "voice"]);
    expect(r.scoreboard[0].path).toBe("Tools.md");
    expect(r.slice?.heading).toBe("TTS");
    expect(r.prompt).toContain("Voice: William (AU English)");
    expect(r.bill.filesOpened).toBe(1);
    expect(r.bill.tokensSpent).toBe(0);
    expect(r.bill.costUsd).toBe(0);
    v.close();
  });

  test("A-01.2: pointer hop lands on a ## heading, serves <= 45 lines, records via", async () => {
    const v = await openFixture("pointer-vault");
    const r = await recall(v, "what is our strategy");
    expect(r.error).toBeUndefined();
    expect(r.scoreboard[0].path).toBe("Plan.md");
    expect(r.via).toBeDefined();
    expect(r.via!.from).toBe("Plan.md");
    expect(r.via!.to).toBe("Strategy.md");
    expect(r.via!.link).toBe("[[Strategy]]");
    expect(r.via!.heading).toBe("Strategy details");
    expect(r.slice!.path).toBe("Strategy.md");
    expect(r.slice!.endLine - r.slice!.startLine + 1).toBeLessThanOrEqual(45);
    expect(r.bill.filesOpened).toBe(2);
    expect(r.prompt).toContain("via pointer from Plan.md");
    v.close();
  });

  test("A-01.3: one/Done regression, no substring match anywhere", async () => {
    const v = await openFixture("tts-vault");
    v.cfg.engine.stoplist = { remove: ["one"] };            // let "one" through as a keyword
    const r = await recall(v, "one");
    expect(r.keywords).toEqual(["one"]);
    expect(r.scoreboard.find(s => s.path === "Done.md")).toBeUndefined();
    expect(r.bill.filesOpened).toBe(0);
    // and "phone" does not leak into "one" either
    expect(r.scoreboard.find(s => s.path.includes("phone"))).toBeUndefined();
    v.close();
  });

  test("A-01.4: all keywords absent -> E_LOW_CONFIDENCE, 0 files opened", async () => {
    const v = await openFixture("tts-vault");
    const r = await recall(v, "xylophone quasar flotilla");
    expect(r.error).toBe("E_LOW_CONFIDENCE");
    expect(r.bill.filesOpened).toBe(0);
    expect(r.slice).toBeUndefined();
    v.close();
  });

  test("R-01.6: all-stopword question -> E_NO_KEYWORDS with stripped tokens, opens nothing", async () => {
    const v = await openFixture("tts-vault");
    const r = await recall(v, "which is the one thing we do");
    expect(r.error).toBe("E_NO_KEYWORDS");
    expect(r.stripped).toEqual(["which", "is", "the", "one", "thing", "we", "do"]);
    expect(r.bill.filesOpened).toBe(0);
    v.close();
  });

  test("A-01.5: repeated recalls yield byte-identical prompts (1000x)", async () => {
    const v = await openFixture("tts-vault");
    const first = (await recall(v, "which tts voice do we use")).prompt;
    for (let i = 0; i < 999; i++) {
      const r = await recall(v, "which tts voice do we use");
      if (r.prompt !== first) expect(r.prompt).toBe(first!);   // fail loud with diff
    }
    expect(first).toBeDefined();
    v.close();
  }, 30_000);

  test("low-confidence floor respects config.minScore (R-01.10)", async () => {
    const v = await openFixture("tts-vault");
    v.cfg.engine.minScore = 99;
    const r = await recall(v, "which tts voice do we use");
    expect(r.error).toBe("E_LOW_CONFIDENCE");
    expect(r.scoreboard.length).toBeGreaterThan(0);            // suggestions still present
    expect(r.bill.filesOpened).toBe(0);
    v.close();
  });

  test("E_FILE_VANISHED: winner deleted between scan and read retries next scorer", async () => {
    const v = await openFixture("tts-vault");
    const orig = v.readNote.bind(v);
    let vanished = false;
    v.readNote = async (rel: string) => {
      if (rel === "Tools.md" && !vanished) { vanished = true; throw new Error("ENOENT"); }
      return orig(rel);
    };
    v.cfg.engine.minScore = 1;
    const r = await recall(v, "tts tools voice");
    // second scorer got served (a pointer hop from it may legitimately land back
    // on the vanished-then-restored file, so assert on the winner, not the slice)
    expect(r.error).toBeUndefined();
    expect(r.bill.filesOpened).toBeLessThanOrEqual(2);
    expect(r.scoreboard[0].path).not.toBe("Tools.md");
    v.close();
  });
});
