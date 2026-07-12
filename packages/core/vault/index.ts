import { tokenize } from "../engine/words";
import { resolveWikilink, type ResolveIndex } from "./resolve";
import type { CortextraIndex, TopicsFile } from "./types";
import type { Entry } from "../memory/catalogue";

export type LinkRec = { srcId: number; raw: string; line: number; kind: 0 | 1; heading?: string };

export type FileEntry = {
  id: number; relPath: string; size: number; mtime: number; ext: string;
  dept: string; fmEnd: number;
  isIndexLike: boolean; isMemory: boolean; isBrainFile: boolean; isConflict: boolean;
  nameTokenList: string[]; aliasList: string[]; tagList: string[];
  headingTokenList: string[];
  headings: Array<{ level: number; line: number; text: string }>;
  linksOut: LinkRec[];
  domains: string[];
};

const pull = <V,>(map: Map<string, V[]>, token: string, v: V) => {
  const arr = map.get(token);
  if (!arr) return;
  const i = arr.indexOf(v);
  if (i >= 0) arr.splice(i, 1);
  if (!arr.length) map.delete(token);
};
const push = <V,>(map: Map<string, V[]>, token: string, v: V) => {
  const arr = map.get(token);
  if (arr) { if (!arr.includes(v)) arr.push(v); }
  else map.set(token, [v]);
};
// Bulk-build fast path: callers guarantee (token, v) is fresh — per-file token
// sets are deduped and removeFileById ran first — so the O(n) includes() guard
// would make hot tokens quadratic across 35k files.
const pushUnchecked = <V,>(map: Map<string, V[]>, token: string, v: V) => {
  const arr = map.get(token);
  if (arr) arr.push(v);
  else map.set(token, [v]);
};

// The in-memory layer PRD-01 recall touches (R-03.7). Built from SQLite at
// startup, patched in place by the watcher and by memory writes.
export class MemIndex implements CortextraIndex {
  files: (FileEntry | undefined)[] = [];          // indexed by id (holes after deletes)
  pathToId = new Map<string, number>();
  private lowerPaths = new Map<string, string>(); // lower relPath -> canonical relPath
  catalogueTokens = new Map<string, number[]>();
  nameTokens = new Map<string, number[]>();
  headingTokens = new Map<string, number[]>();
  topics = new Map<string, number>();
  private basenames = new Map<string, string[]>(); // lower basename -> relPaths
  private aliases = new Map<string, string[]>();   // lower alias -> relPaths
  private sortedNames: string[] | null = null;
  private nextId = 1;
  private catalogueEntries = new Map<string, { entry: Entry; fileId: number | null }>();
  private topicsRaw: Record<string, string> = {};

  // Which extensions count as notes (indexing.extensions); Vault sets this
  // right after construction. Default keeps the classic markdown-only behavior.
  noteExts = new Set(["md"]);

  // ---- VaultIndex surface (PRD-01 B.2) ----
  path(id: number): string { return this.files[id]?.relPath ?? ""; }
  mtime(id: number): number { return this.files[id]?.mtime ?? 0; }
  isExcluded(id: number): boolean {
    const f = this.files[id];
    return !f || f.isConflict || !this.noteExts.has(f.ext);
  }
  private prefixMemo = new Map<string, number[]>();
  namePrefixLookup(prefix: string): number[] {
    if (prefix.length < 3) return [];
    if (!this.sortedNames) {
      this.sortedNames = [...this.nameTokens.keys()].sort();
      this.prefixMemo.clear();
    }
    const memo = this.prefixMemo.get(prefix);
    if (memo) return memo;
    const names = this.sortedNames;
    let lo = 0, hi = names.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (names[mid] < prefix) lo = mid + 1; else hi = mid; }
    const out = new Set<number>();
    for (let i = lo; i < names.length && names[i].startsWith(prefix); i++)
      for (const id of this.nameTokens.get(names[i]) ?? []) out.add(id);
    const arr = [...out];
    if (this.prefixMemo.size > 10_000) this.prefixMemo.clear();
    this.prefixMemo.set(prefix, arr);
    return arr;
  }

  // ---- construction / patching ----
  idFor(relPath: string): number | undefined { return this.pathToId.get(relPath); }
  byId(id: number): FileEntry | undefined { return this.files[id]; }
  get all(): FileEntry[] { return this.files.filter((f): f is FileEntry => !!f); }

  addFile(f: Omit<FileEntry, "id"> & { id?: number }): FileEntry {
    const existing = this.pathToId.get(f.relPath);
    if (existing !== undefined) this.removeFileById(existing);
    const id = f.id ?? this.nextId++;
    if (id >= this.nextId) this.nextId = id + 1;
    const entry: FileEntry = { ...f, id };
    this.files[id] = entry;
    this.pathToId.set(f.relPath, id);
    this.lowerPaths.set(f.relPath.toLowerCase(), f.relPath);
    if (this.noteExts.has(entry.ext)) {
      const base = f.relPath.split("/").pop()!.replace(/\.[^./]+$/, "").toLowerCase();
      pushUnchecked(this.basenames, base, f.relPath);
      for (const a of entry.aliasList) push(this.aliases, a.toLowerCase(), f.relPath);
      for (const t of new Set([...entry.nameTokenList,
                               ...entry.aliasList.flatMap(a => tokenize(a))]))
        pushUnchecked(this.nameTokens, t, id);
      for (const t of new Set(entry.headingTokenList)) pushUnchecked(this.headingTokens, t, id);
      this.sortedNames = null;
    }
    this.resolveMemo.clear();
    return entry;
  }

  removeFile(relPath: string): void {
    const id = this.pathToId.get(relPath);
    if (id !== undefined) this.removeFileById(id);
  }

  private removeFileById(id: number): void {
    const f = this.files[id];
    if (!f) return;
    this.pathToId.delete(f.relPath);
    this.lowerPaths.delete(f.relPath.toLowerCase());
    if (this.noteExts.has(f.ext)) {
      const base = f.relPath.split("/").pop()!.replace(/\.[^./]+$/, "").toLowerCase();
      pull(this.basenames, base, f.relPath);
      for (const a of f.aliasList) pull(this.aliases, a.toLowerCase(), f.relPath);
      for (const t of new Set([...f.nameTokenList, ...f.aliasList.flatMap(a => tokenize(a))]))
        pull(this.nameTokens, t, id);
      for (const t of new Set(f.headingTokenList)) pull(this.headingTokens, t, id);
      this.sortedNames = null;
    }
    for (const [token, ids] of [...this.catalogueTokens]) {
      const i = ids.indexOf(id);
      if (i >= 0) { ids.splice(i, 1); if (!ids.length) this.catalogueTokens.delete(token); }
    }
    for (const [tok, owner] of [...this.topics]) if (owner === id) this.topics.delete(tok);
    this.files[id] = undefined;
    this.resolveMemo.clear();
  }

  // ---- wikilink resolution (R-03.9) ----
  // One closure object for the resolver's lifetime: it reads the live maps, so
  // it stays correct as files come and go (and costs nothing per resolve).
  private readonly resolveIx: ResolveIndex = {
    // Obsidian treats vault paths case-insensitively on the platforms it ships on
    byRelPath: (p) => this.pathToId.has(p) || this.lowerPaths.has(p.toLowerCase()),
    byBasename: (key) => this.basenames.get(key) ?? [],
    byAlias: (key) => this.aliases.get(key) ?? [],
  };
  private resolveMemo = new Map<string, string | null>();
  resolve(linkText: string, fromPath: string): string | null {
    const dir = fromPath.includes("/") ? fromPath.slice(0, fromPath.lastIndexOf("/")) : "";
    const memoKey = `${linkText}\0${dir}`;
    const hit = this.resolveMemo.get(memoKey);
    if (hit !== undefined) return hit;
    const result = this.resolveUncached(linkText, fromPath);
    if (this.resolveMemo.size > 200_000) this.resolveMemo.clear();
    this.resolveMemo.set(memoKey, result);
    return result;
  }
  private resolveUncached(linkText: string, fromPath: string): string | null {
    let text = linkText;
    if (/^\.\.?\//.test(text)) {                   // markdown links are file-relative
      const parts = (fromPath.includes("/") ? fromPath.slice(0, fromPath.lastIndexOf("/")) : "")
        .split("/").filter(Boolean);
      for (const seg of text.split("/")) {
        if (seg === "." || seg === "") continue;
        if (seg === "..") parts.pop(); else parts.push(seg);
      }
      text = parts.join("/");
      if (!text.includes("/")) text = `./${text}`.slice(2) || text;   // keep explicit-path semantics
      if (!text.includes("/")) {
        // root-level target: force the explicit-path branch by matching relPath directly
        const p = text.toLowerCase().endsWith(".md") ? text : `${text}.md`;
        return this.resolveIx.byRelPath(p) ? this.normalizeCase(p) : null;
      }
    }
    const r = resolveWikilink(text, fromPath, this.resolveIx);
    if (r === null) return null;
    return this.normalizeCase(r);
  }
  private normalizeCase(r: string): string {
    if (this.pathToId.has(r)) return r;
    return this.lowerPaths.get(r.toLowerCase()) ?? r;   // normalize explicit-path case hits
  }

  // ---- catalogue + topics (the +3 and +4 signals) ----
  applyCatalogue(entries: Entry[]): void {
    this.catalogueTokens.clear();
    this.catalogueEntries.clear();
    for (const e of entries) this.applyCatalogueEntry(e);
  }
  applyCatalogueEntry(e: Entry): void {
    const fileId = this.targetFileId(e.target);
    this.catalogueEntries.set(e.id, { entry: e, fileId });
    if (fileId === null) return;
    for (const k of e.keywords) push(this.catalogueTokens, k, fileId);
  }
  removeCatalogueEntry(entryId: string): void {
    const rec = this.catalogueEntries.get(entryId);
    if (!rec) return;
    this.catalogueEntries.delete(entryId);
    if (rec.fileId === null) return;
    for (const k of rec.entry.keywords) pull(this.catalogueTokens, k, rec.fileId);
  }
  targetFileId(target: string): number | null {
    const clean = target.trim();
    const direct = this.pathToId.get(clean.endsWith(".md") ? clean : `${clean}.md`);
    if (direct !== undefined) return direct;
    const resolved = this.resolve(clean, "_brain/index.md");
    return resolved ? this.pathToId.get(resolved) ?? null : null;
  }

  applyTopics(t: TopicsFile): void {
    this.topics.clear();
    this.topicsRaw = { ...t.topics };
    for (const [token, path] of Object.entries(t.topics)) {
      const id = this.targetFileId(path);
      if (id !== null) this.topics.set(token.toLowerCase(), id);
    }
  }

  // ---- PRD-02 R-02.7: no-rescan patches ----
  applyMemoryAdded(id: string, notePath: string, keywords: string[]): void {
    const base = notePath.split("/").pop()!.replace(/\.md$/i, "");
    const entry = this.addFile({
      relPath: notePath, size: 0, mtime: Date.now(), ext: "md",
      dept: "_brain", fmEnd: 0,
      isIndexLike: false, isMemory: true, isBrainFile: true, isConflict: false,
      nameTokenList: tokenize(base), aliasList: [], tagList: [],
      headingTokenList: [], headings: [], linksOut: [], domains: [],
    });
    for (const k of keywords) push(this.catalogueTokens, k, entry.id);
    this.catalogueEntries.set(id, {
      entry: { id, kind: "M", keywords, description: "", target: notePath.replace(/\.md$/i, ""), lineNo: -1 },
      fileId: entry.id,
    });
  }
  applyMemoryRemoved(id: string, notePath: string): void {
    this.removeCatalogueEntry(id);
    this.removeFile(notePath);
  }

  // ---- graph support ----
  backlinkCounts(): Map<string, number> {
    const counts = new Map<string, number>();
    for (const f of this.all) {
      for (const l of f.linksOut) {
        const to = this.resolve(l.raw, f.relPath);
        if (to) counts.set(to, (counts.get(to) ?? 0) + 1);
      }
    }
    return counts;
  }
  get catalogueRows(): Array<{ entry: Entry; fileId: number | null }> {
    return [...this.catalogueEntries.values()];
  }
  get topicOwners(): Record<string, string> { return this.topicsRaw; }
}

