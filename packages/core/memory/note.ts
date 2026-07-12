import { parse as parseYaml } from "yaml";
import { tokenize, effectiveStoplist } from "../engine/words";
import { serializeLine, type Entry } from "./catalogue";
import type { EngineConfig } from "../vault/config";

const FM = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;

export type MemoryNote = {
  id?: string; topics: string[]; created?: string; source?: string;
  mergedFrom?: string[]; title: string; body: string;
};

export const firstSentence = (s: string) =>
  (s.split(/(?<=[.!?])\s/)[0] ?? s).slice(0, 140);

// Parse a memory note's frontmatter + body. Tolerant: malformed yaml yields
// empty frontmatter, never a throw (doctor relies on this).
export function parseMemoryNote(raw: string): MemoryNote {
  let id: string | undefined, topics: string[] = [], created: string | undefined,
      source: string | undefined, mergedFrom: string[] | undefined;
  let rest = raw;
  const fm = FM.exec(raw);
  if (fm) {
    rest = raw.slice(fm[0].length);
    try {
      const y = parseYaml(fm[1]) ?? {};
      id = y.id !== undefined ? String(y.id) : undefined;
      topics = [y.topics ?? []].flat().map(String).map(t => t.toLowerCase());
      created = y.created !== undefined ? String(y.created) : undefined;
      source = y.source !== undefined ? String(y.source) : undefined;
      if (y.merged_from) mergedFrom = [y.merged_from].flat().map(String);
    } catch { /* malformed yaml: treat as no frontmatter */ }
  }
  const lines = rest.split("\n");
  const h1 = lines.findIndex(l => /^#\s+/.test(l));
  const title = h1 >= 0 ? lines[h1].replace(/^#\s+/, "").trim()
                        : (lines.find(l => l.trim()) ?? "").trim();
  const body = (h1 >= 0 ? lines.slice(h1 + 1) : lines).join("\n").trim();
  return { id, topics, created, source, mergedFrom, title, body };
}

export function renderMemoryNote(n: { id: string; topics: string[]; created: string;
                                      source: string; title: string; body: string;
                                      mergedFrom?: string[] }): string {
  const fm = ["---", `id: ${n.id}`, `topics: [${n.topics.join(", ")}]`,
    `created: ${n.created}`, `source: ${n.source}`];
  if (n.mergedFrom?.length) fm.push(`merged_from: [${n.mergedFrom.join(", ")}]`);
  fm.push("---");
  return [...fm, `# ${n.title}`, "", n.body, ""].join("\n");
}

// Keywords column = topics ∪ title tokens, stop-listed (R-02.6). No model, ever.
export function deriveKeywords(topics: string[], title: string, cfg: EngineConfig): string[] {
  const stop = effectiveStoplist(cfg);
  return [...new Set([...topics.map(t => t.toLowerCase()), ...tokenize(title)])]
    .filter(k => !stop.has(k));
}

// Regenerate the catalogue line for a memory note from its own content (used by
// restore and the doctor's orphan repair; identical math to remember()).
export function entryFromNote(raw: string, id: string, notePath: string,
                              cfg: EngineConfig): Omit<Entry, "lineNo"> {
  const n = parseMemoryNote(raw);
  return { id, kind: "M", keywords: deriveKeywords(n.topics, n.title, cfg),
           description: firstSentence(n.body || n.title),
           target: notePath.replace(/\.md$/i, "") };
}

export function lineFromNote(raw: string, id: string, notePath: string, cfg: EngineConfig): string {
  return serializeLine(entryFromNote(raw, id, notePath, cfg));
}
