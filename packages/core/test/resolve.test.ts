import { test, expect, describe } from "bun:test";
import { openFixture } from "./helpers";

// A-03.4: 20 curated wikilink resolution cases matching Obsidian behavior.
describe("wikilink resolution (R-03.9)", async () => {
  const v = await openFixture("resolution-vault");
  const from = (f: string, link: string) => v.index.resolve(link, f);

  const cases: Array<[string, string, string | null]> = [
    // [fromPath, link, expected]
    ["A/Source.md", "Only", "A/Only.md"],                     // 1 unique basename
    ["Note.md", "Only", "A/Only.md"],                         // 2 unique from root
    ["A/Source.md", "Note", "A/Note.md"],                     // 3 ambiguous: same folder wins
    ["B/Sub/Deep.md", "Note", "Note.md"],                     // 4 ambiguous elsewhere: shallower wins
    ["Note.md", "Note", "Note.md"],                           // 5 self / shallower
    ["B/Note.md", "Note", "B/Note.md"],                       // 6 same folder
    ["A/Source.md", "Deep", "B/Sub/Deep.md"],                 // 7 unique deep basename
    ["A/Source.md", "dee", "B/Sub/Deep.md"],                  // 8 alias
    ["A/Source.md", "deepest", "B/Sub/Deep.md"],              // 9 second alias
    ["A/Source.md", "DEE", "B/Sub/Deep.md"],                  // 10 alias case-insensitive
    ["A/Source.md", "B/Sub/Deep", "B/Sub/Deep.md"],           // 11 explicit path w/o extension
    ["A/Source.md", "B/Sub/Deep.md", "B/Sub/Deep.md"],        // 12 explicit path with extension
    ["A/Source.md", "b/sub/deep.md", "B/Sub/Deep.md"],        // 13 explicit path case-normalized
    ["A/Source.md", "Missing", null],                         // 14 dangling
    ["A/Source.md", "B/Sub/Missing", null],                   // 15 dangling explicit path
    ["A/Source.md", "note", "A/Note.md"],                     // 16 basename case-insensitive
    ["A/Source.md", " Note ", "A/Note.md"],                   // 17 trimmed
    ["A/Source.md", "../B/Note.md", "B/Note.md"],             // 18 relative md link
    ["B/Sub/Deep.md", "../Note.md", "B/Note.md"],             // 19 relative up one
    ["A/Source.md", "./Note.md", "A/Note.md"],                // 20 relative same dir
  ];

  cases.forEach(([f, link, want], i) => {
    test(`case ${i + 1}: [[${link}]] from ${f} -> ${want}`, () => {
      expect(from(f, link)).toBe(want);
    });
  });

  test("ambiguity from an unrelated folder prefers shallower then lexicographic", () => {
    expect(from("Note.md", "Note")).toBe("Note.md");
    // from a folder with no sibling Note.md: root note is shallower than A/ or B/
    expect(from("B/Sub/Deep.md", "Only")).toBe("A/Only.md");
  });
});
