import { test, expect, describe } from "bun:test";
import { parseLine, serializeLine, parseCatalogue, Catalogue } from "../memory/catalogue";

describe("catalogue grammar R-02.1", () => {
  test("valid M and P lines parse", () => {
    const m = parseLine(
      "- M-20260706-183012-tts-voice | tts, voice, william | We use William (AU English) for all TTS output | [[_brain/memories/M-20260706-183012-tts-voice]]", 1)!;
    expect(m).toMatchObject({ id: "M-20260706-183012-tts-voice", kind: "M",
      keywords: ["tts", "voice", "william"], target: "_brain/memories/M-20260706-183012-tts-voice" });
    const p = parseLine(
      "- P-tools | tools, tts, hotkeys | Master tools reference: TTS voices, hotkeys, CLI aliases | [[Tools]]", 2)!;
    expect(p).toMatchObject({ id: "P-tools", kind: "P", target: "Tools" });
  });

  test("invalid lines return null, never guessed at", () => {
    for (const bad of [
      "- X-123 | a | b | [[c]]",              // bad prefix
      "- M-abc | only three | fields",        // missing link
      "- M-abc | a | b | [[c]] | extra",      // extra field
      "not a list item at all",
      "- M-abc | a | b | no-link",
    ]) expect(parseLine(bad, 1)).toBeNull();
  });

  test("serializeLine strips pipes and newlines from the description", () => {
    const line = serializeLine({ id: "M-1a", kind: "M", keywords: ["k"],
      description: "has | pipe\nand newline", target: "t" });
    expect(line).toBe("- M-1a | k | has / pipe and newline | [[t]]");
    expect(parseLine(line, 1)).not.toBeNull();
  });

  test("parseCatalogue reports malformed line numbers, skips non-list lines", () => {
    const { entries, malformed } = parseCatalogue([
      "# Brain catalogue", "",
      "- M-1a | k | ok | [[t]]",
      "- M-broken without pipes",
      "regular prose", "",
    ].join("\n"));
    expect(entries).toHaveLength(1);
    expect(malformed).toEqual([4]);
  });

  test("quarantined section is parsed separately and never scored", () => {
    const c = Catalogue.parse([
      "# Brain catalogue", "",
      "- M-1a | k | live | [[t]]",
      "",
      "## quarantined",
      "- M-2b | k | dead | [[gone]]",
    ].join("\n"));
    expect(c.entries).toHaveLength(1);
    expect(c.entries[0].id).toBe("M-1a");
    expect(c.quarantined).toHaveLength(1);
    expect(c.quarantined[0].id).toBe("M-2b");
  });
});
