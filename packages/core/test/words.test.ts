import { test, expect, describe } from "bun:test";
import { words, tokenize, effectiveStoplist, DEFAULT_STOPLIST } from "../engine/words";
import { engineCfg } from "./helpers";

describe("words() R-01.3..R-01.6", () => {
  test("stop list matches Appendix A verbatim", () => {
    // The PRD prose says "45 entries" but the normative Appendix A list carries
    // 46 words; where they conflict the reference code is normative.
    expect(DEFAULT_STOPLIST.length).toBe(46);
    expect(new Set(DEFAULT_STOPLIST).size).toBe(46);
    for (const w of ["a", "which", "one", "thing", "how", "not"])
      expect(DEFAULT_STOPLIST).toContain(w);
  });

  test("golden example: Which TTS voice do we use?", () => {
    expect(words("Which TTS voice do we use?", engineCfg())).toEqual(["tts", "voice"]);
  });

  test("punctuation and unicode normalize away", () => {
    expect(tokenize("Café-menu:  déjà_vu!!")).toEqual(["caf", "menu", "d", "j", "vu"]);
    expect(words("hello... WORLD?!", engineCfg())).toEqual(["hello", "world"]);
  });

  test("NFC normalization applies before tokenizing", () => {
    const composed = "café";           // é as one code point
    const decomposed = "café";        // e + combining acute
    expect(tokenize(composed)).toEqual(tokenize(decomposed));
  });

  test("dedupe preserves first-seen order", () => {
    expect(words("voice tts voice tts pipeline", engineCfg()))
      .toEqual(["voice", "tts", "pipeline"]);
  });

  test("stoplist add/remove via config", () => {
    const cfg = engineCfg({ stoplist: { add: ["voice"], remove: ["one"] } });
    const stop = effectiveStoplist(cfg);
    expect(stop.has("voice")).toBe(true);
    expect(stop.has("one")).toBe(false);
    expect(words("one voice", cfg)).toEqual(["one"]);
  });

  test("zero survivors leaves empty list (E_NO_KEYWORDS upstream)", () => {
    expect(words("the of and is a", engineCfg())).toEqual([]);
  });

  test("one/Done: tokenizer emits whole tokens only (R-01.5)", () => {
    expect(tokenize("Done")).toEqual(["done"]);
    expect(tokenize("phone one Done")).toEqual(["phone", "one", "done"]);
    expect(tokenize("done").includes("one")).toBe(false);
  });
});
