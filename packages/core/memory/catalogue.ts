export type Entry = { id: string; kind: "M" | "P"; keywords: string[];
                      description: string; target: string; lineNo: number };

// - {id} | {keywords} | {description} | [[{link}]]
const LINE = /^- ((M|P)-[a-z0-9][a-z0-9-]*) \| ([^|]*) \| ([^|]*) \| \[\[([^\]]+)\]\]\s*$/i;

export function parseLine(raw: string, lineNo: number): Entry | null {
  const m = LINE.exec(raw);
  if (!m) return null;
  return { id: m[1], kind: m[2].toUpperCase() as "M" | "P",
           keywords: m[3].split(",").map(s => s.trim().toLowerCase()).filter(Boolean),
           description: m[4].trim(), target: m[5].trim(), lineNo };
}

export function serializeLine(e: Omit<Entry, "lineNo">): string {
  const clean = (s: string) => s.replace(/\|/g, "/").replace(/\n/g, " ").trim();
  return `- ${e.id} | ${e.keywords.join(", ")} | ${clean(e.description)} | [[${e.target}]]`;
}

export function parseCatalogue(text: string) {
  const entries: Entry[] = []; const malformed: number[] = [];
  text.split("\n").forEach((raw, i) => {
    if (!raw.startsWith("- ")) return;                 // headers/blank lines pass through
    const e = parseLine(raw, i + 1);
    e ? entries.push(e) : malformed.push(i + 1);       // never guess at a bad line (R-02.1)
  });
  return { entries, malformed };
}

export const QUARANTINE_HEADING = "## quarantined";

// Vault-facing view: entries under the "## quarantined" section are visible to
// the doctor and the UI but never scored (R-02.13.3/4).
export class Catalogue {
  entries: Entry[] = [];
  quarantined: Entry[] = [];
  malformed: number[] = [];

  static parse(text: string): Catalogue {
    const c = new Catalogue();
    const lines = text.split("\n");
    const qStart = lines.findIndex(l => l.trim().toLowerCase() === QUARANTINE_HEADING);
    const live = qStart === -1 ? text : lines.slice(0, qStart).join("\n");
    const quarantined = qStart === -1 ? "" : lines.slice(qStart + 1).join("\n");
    const p = parseCatalogue(live);
    c.entries = p.entries;
    c.malformed = p.malformed;
    if (quarantined) {
      const q = parseCatalogue(quarantined);
      c.quarantined = q.entries.map(e => ({ ...e, lineNo: e.lineNo + qStart + 1 }));
    }
    return c;
  }

  byId(id: string): Entry | undefined { return this.entries.find(e => e.id === id); }
  add(e: Entry): void { this.entries.push(e); }
  removeById(id: string): void { this.entries = this.entries.filter(e => e.id !== id); }
  replace(e: Entry): void {
    const i = this.entries.findIndex(x => x.id === e.id);
    if (i >= 0) this.entries[i] = e; else this.entries.push(e);
  }
}
