import { readFile, readdir, stat, rename, rm, mkdir, open } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { homedir } from "node:os";
import { scanMarkdown, type ScanRecord } from "./scan";
import { openCache, CacheStore, F_INDEXY, F_MEMORY, F_BRAIN, F_CONFLICT, packFlags } from "./cache";
import { MemIndex, type FileEntry } from "./index";
import { makeExcluder } from "./glob";
import { EventBus } from "./bus";
import { loadConfig, type VaultConfig } from "./config";
import { Catalogue } from "../memory/catalogue";
import { writeFileAtomic, replayJournal, type BrainIO } from "../memory/atomic";
import { tokenize } from "../engine/words";
import type { NoteFile } from "../engine/recall";
import type { TopicsFile } from "./types";

export const cortextraHome = (): string =>
  process.env.CORTEXTRA_HOME ?? join(homedir(), ".cortextra");

export class VaultError extends Error {
  constructor(public code: "E_NO_BRAIN" | "E_NOT_FOUND", detail: string) { super(`${code}: ${detail}`); }
}

const INDEX_HEADER = [
  "# Brain catalogue", "",
  "One line per memory or pinned document. Managed by Cortextra (`cortextra remember`,",
  "`cortextra pin`); edit through the tools, not by hand.", "",
].join("\n");

type WalkEntry = { relPath: string; size: number; mtime: number; ext: string };

async function pool<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) { const mine = i++; out[mine] = await fn(items[mine]); }
  }));
  return out;
}

export class Vault {
  path!: string;
  cfg!: VaultConfig;
  index = new MemIndex();
  catalogue = new Catalogue();
  topics: TopicsFile = { version: 1, topics: {} };
  bus = new EventBus();
  cache!: CacheStore;
  brainDir!: string;
  watcherStatus: "off" | "watching" | "polling" = "off";
  io!: BrainIO;
  noteExts = new Set(["md"]);            // indexing.extensions, normalized
  private lockChain: Promise<unknown> = Promise.resolve();
  private excluder!: ReturnType<typeof makeExcluder>;
  private home!: string;

  static async open(vaultPath: string, opts: { home?: string } = {}): Promise<Vault> {
    const v = new Vault();
    v.path = vaultPath;
    v.home = opts.home ?? cortextraHome();
    const cfg = await loadConfig(vaultPath);
    if (!cfg || !cfg.vaultId)
      throw new VaultError("E_NO_BRAIN", `${vaultPath} has no _brain/config.json (run: cortextra init)`);
    v.cfg = cfg;
    v.brainDir = join(vaultPath, cfg.brainDir);
    v.noteExts = new Set(["md",
      ...(cfg.indexing?.extensions ?? []).map(e => e.replace(/^\./, "").toLowerCase())]);
    v.excluder = makeExcluder(cfg.exclude);
    v.io = v.makeIO();
    await mkdir(join(v.home, "cache"), { recursive: true });
    await mkdir(join(v.home, "locks"), { recursive: true });
    v.cache = new CacheStore(openCache(join(v.home, "cache", `${cfg.vaultId}.sqlite`)));
    await replayJournal(v.brainDir, v.io).catch(() => null);  // R-02.5: startup repair
    await v.scan();
    await v.reloadBrain();
    return v;
  }

  // ---- paths and raw IO ----
  abs(rel: string): string { return join(this.path, rel); }
  relOf(absPath: string): string {
    return absPath.slice(this.path.length).replace(/^[\\/]/, "").replace(/\\/g, "/");
  }
  async readFileRel(rel: string): Promise<string> { return readFile(this.abs(rel), "utf8"); }
  async noteExists(rel: string): Promise<boolean> { return existsSync(this.abs(rel)); }
  async readBrainFile(name: string): Promise<string> {
    try { return await readFile(join(this.brainDir, name), "utf8"); }
    catch { return name === "index.md" ? INDEX_HEADER : ""; }
  }
  async listDir(rel: string): Promise<string[]> {
    try { return (await readdir(this.abs(rel))).sort(); } catch { return []; }
  }
  async walkBrain(): Promise<string[]> {
    const out: string[] = [];
    const walk = async (rel: string) => {
      const entries = (await readdir(this.abs(rel), { withFileTypes: true }).catch(() => []))
        .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      for (const e of entries) {
        const r = `${rel}/${e.name}`;
        if (e.isDirectory()) await walk(r); else out.push(r);
      }
    };
    await walk(this.cfg.brainDir);
    return out;
  }
  async move(fromRel: string, toRel: string): Promise<void> {
    await mkdir(dirname(this.abs(toRel)), { recursive: true });
    await rename(this.abs(fromRel), this.abs(toRel));
  }
  async removeRel(rel: string): Promise<void> { await rm(this.abs(rel), { force: true }); }

  // ---- catalogue file surgery (always atomic, R-03.11) ----
  async rewriteIndexWithout(line: string): Promise<void> {
    const text = await this.readBrainFile("index.md");
    const next = text.split("\n").filter(l => l !== line).join("\n");
    await writeFileAtomic(join(this.brainDir, "index.md"), next.endsWith("\n") ? next : next + "\n");
  }
  async replaceIndexLine(oldLine: string, newLine: string): Promise<void> {
    const text = await this.readBrainFile("index.md");
    const lines = text.split("\n");
    const i = lines.indexOf(oldLine);
    if (i >= 0) lines[i] = newLine; else lines.push(newLine);
    const next = lines.join("\n");
    await writeFileAtomic(join(this.brainDir, "index.md"), next.endsWith("\n") ? next : next + "\n");
  }

  private makeIO(): BrainIO {
    return {
      noteExists: (p) => this.noteExists(p),
      trashExists: (p) => this.noteExists(p),
      catalogueHasLine: async (line) =>
        (await this.readBrainFile("index.md")).split("\n").includes(line),
      ensureCatalogueLine: async (line) => {
        const text = await this.readBrainFile("index.md");
        if (!text.split("\n").includes(line))
          await writeFileAtomic(join(this.brainDir, "index.md"), text.trimEnd() + "\n" + line + "\n");
      },
      removeCatalogueLine: (line) => this.rewriteIndexWithout(line),
      replaceCatalogueLine: (o, n) => this.replaceIndexLine(o, n),
    };
  }

  // ---- the per-vault mutex: in-process chain + machine-local lockfile ----
  async withLock<T>(fn: () => Promise<T>): Promise<T> {
    const run = async (): Promise<T> => {
      const lockPath = join(this.home, "locks", `${this.cfg.vaultId}.lock`);
      let fh = null;
      for (let tries = 0; fh === null; tries++) {
        try { fh = await open(lockPath, "wx"); }
        catch {
          const s = await stat(lockPath).catch(() => null);
          if (s && Date.now() - s.mtimeMs > 30_000) await rm(lockPath, { force: true }); // stale
          else if (tries > 200) throw new Error("vault lock timeout");
          else await new Promise(r => setTimeout(r, 25));
        }
      }
      try { return await fn(); }
      finally { await fh.close(); await rm(lockPath, { force: true }); }
    };
    const next = this.lockChain.then(run, run);
    this.lockChain = next.catch(() => undefined);
    return next;
  }

  // ---- engine surface ----
  async readNote(rel: string): Promise<NoteFile> {
    const body = await readFile(this.abs(rel), "utf8");
    const bytes = Buffer.byteLength(body, "utf8");
    const rec = scanMarkdown(rel, body, { size: bytes, mtime: 0 });
    return { lines: body.split("\n"), headings: rec.headings, fmEnd: rec.fmEnd, bytes };
  }
  flagStale(rel: string): void {
    void this.rescanFile(rel).catch(() => this.index.removeFile(rel));
  }
  resolveWikilink = (linkText: string, fromPath: string): string | null =>
    this.index.resolve(linkText, fromPath);
  isIndexLike = (rel: string): boolean => {
    const id = this.index.idFor(rel);
    return id !== undefined && (this.index.byId(id)?.isIndexLike ?? false);
  };
  resolveTarget(target: string): string | null {
    const id = this.index.targetFileId(target);
    return id === null ? null : this.index.path(id);
  }

  // ---- scanning ----
  // Windows: native FindFirstFileW enumeration returns size+mtime for free.
  // Elsewhere: enumerate, then stat through a wide pool (R-03.5).
  private async walkFs(): Promise<WalkEntry[]> {
    try {
      const { winWalkAvailable, winWalk } = await import("./winwalk");
      if (winWalkAvailable) {
        return winWalk(this.path, rel => this.excluder.dir(rel))
          .filter(f => !this.excluder.file(f.relPath))
          .map(f => ({ relPath: f.relPath, size: f.size, mtime: f.mtime,
            ext: f.relPath.includes(".") ? f.relPath.split(".").pop()!.toLowerCase() : "" }));
      }
    } catch { /* FFI unavailable: fall through to the portable walk */ }
    const rels: string[] = [];
    const walk = async (relDir: string): Promise<void> => {
      const entries = await readdir(relDir ? this.abs(relDir) : this.path, { withFileTypes: true })
        .catch(() => []);
      await Promise.all(entries.map(async e => {
        const rel = relDir ? `${relDir}/${e.name}` : e.name;
        if (e.isDirectory()) {
          if (!this.excluder.dir(rel)) await walk(rel);
          return;
        }
        if (!this.excluder.file(rel)) rels.push(rel);
      }));
    };
    await walk("");
    const out = await pool(rels, 256, async rel => {
      const s = await stat(this.abs(rel)).catch(() => null);
      if (!s) return null;
      const ext = rel.includes(".") ? rel.split(".").pop()!.toLowerCase() : "";
      return { relPath: rel, size: s.size, mtime: Math.floor(s.mtimeMs), ext };
    });
    return out.filter((e): e is WalkEntry => e !== null);
  }

  // Cold or warm reconcile: the walk finds adds/changes/removes, only changed
  // markdown is re-read (R-03.5); everything then loads from the cache so cold
  // and warm starts build identical indexes (A-03.5).
  async scan(): Promise<{ scanned: number; total: number }> {
    const found = await this.walkFs();
    const cached = new Map(this.cache.loadFiles().map(f => [f.relPath, f]));
    const foundPaths = new Set(found.map(f => f.relPath));
    const toScan: WalkEntry[] = [];
    const toTouch: WalkEntry[] = [];
    for (const f of found) {
      const c = cached.get(f.relPath);
      const changed = !c || c.size !== f.size || c.mtime !== f.mtime;
      if (this.noteExts.has(f.ext) && changed) toScan.push(f);
      else if (!c) toTouch.push(f);
      else if (changed) toTouch.push(f);
    }
    const removed = [...cached.keys()].filter(p => !foundPaths.has(p));
    const records = await pool(toScan, 128, async f => {
      const body = await readFile(this.abs(f.relPath), "utf8").catch(() => null);
      return body === null ? null : scanMarkdown(f.relPath, body, { size: f.size, mtime: f.mtime });
    });
    this.cache.batchUpsertMarkdown(records.filter((r): r is ScanRecord => r !== null));
    this.cache.transaction(() => {
      for (const f of toTouch) if (!this.noteExts.has(f.ext))
        this.cache.upsertOther(f.relPath, f.size, f.mtime, f.ext, this.deptOf(f.relPath));
      for (const p of removed) this.cache.remove(p);
    });
    this.cache.setMeta("lastFullScan", new Date().toISOString());
    this.buildIndexFromCache();
    return { scanned: toScan.length, total: found.length };
  }

  private buildIndexFromCache(): void {
    this.index = new MemIndex();
    this.index.noteExts = this.noteExts;
    const files = this.cache.loadFiles();
    const nameTok = new Map<number, string[]>();
    for (const [tok, id] of this.cache.loadPairs("name_tokens", "token", "fileId"))
      (nameTok.get(id) ?? nameTok.set(id, []).get(id)!).push(tok);
    const headTok = new Map<number, string[]>();
    for (const [tok, id] of this.cache.loadPairs("heading_tokens", "token", "fileId"))
      (headTok.get(id) ?? headTok.set(id, []).get(id)!).push(tok);
    const aliasBy = new Map<number, string[]>();
    for (const [al, id] of this.cache.loadPairs("aliases", "alias", "fileId"))
      (aliasBy.get(id) ?? aliasBy.set(id, []).get(id)!).push(al);
    const tagBy = new Map<number, string[]>();
    for (const [tg, id] of this.cache.loadPairs("tags", "tag", "fileId"))
      (tagBy.get(id) ?? tagBy.set(id, []).get(id)!).push(tg);
    const domBy = new Map<number, string[]>();
    for (const [dm, id] of this.cache.loadPairs("domains", "domain", "fileId"))
      (domBy.get(id) ?? domBy.set(id, []).get(id)!).push(dm);
    const headBy = new Map<number, Array<{ level: number; line: number; text: string }>>();
    for (const h of this.cache.loadHeadings())
      (headBy.get(h.fileId) ?? headBy.set(h.fileId, []).get(h.fileId)!)
        .push({ level: h.level, line: h.line, text: h.text });
    const linksBySrc = new Map<number, Array<{ srcId: number; raw: string; line: number; kind: number }>>();
    for (const l of this.cache.loadLinks())
      (linksBySrc.get(l.srcId) ?? linksBySrc.set(l.srcId, []).get(l.srcId)!).push(l);
    for (const f of files) {
      this.index.addFile({
        id: f.id, relPath: f.relPath, size: f.size, mtime: f.mtime, ext: f.ext,
        dept: this.deptOf(f.relPath), fmEnd: f.fmEnd ?? 0,
        isIndexLike: !!(f.flags & F_INDEXY), isMemory: !!(f.flags & F_MEMORY),
        isBrainFile: !!(f.flags & F_BRAIN), isConflict: !!(f.flags & F_CONFLICT),
        nameTokenList: this.noteExts.has(f.ext)
          ? (nameTok.get(f.id) ?? tokenize(f.relPath.split("/").pop()!.replace(/\.[^./]+$/, "")))
          : [],
        aliasList: aliasBy.get(f.id) ?? [],
        tagList: tagBy.get(f.id) ?? [],
        headingTokenList: headTok.get(f.id) ?? [],
        headings: headBy.get(f.id) ?? [],
        linksOut: (linksBySrc.get(f.id) ?? []).map(l => ({
          srcId: l.srcId, raw: l.raw, line: l.line, kind: l.kind as 0 | 1 })),
        domains: domBy.get(f.id) ?? [],
      });
    }
  }

  deptOf(relPath: string): string {
    const o = this.cfg.departments.overrides;
    for (const [prefix, name] of Object.entries(o))
      if (relPath === prefix || relPath.startsWith(prefix + "/")) return name;
    return relPath.includes("/") ? relPath.split("/")[0] : "Root";
  }

  hubPath(): string | null {
    if (this.cfg.hubNote !== "auto")
      return this.index.pathToId.has(this.cfg.hubNote) ? this.cfg.hubNote : null;
    for (const p of ["CLAUDE.md", "Home.md", "Index.md"])
      if (this.index.pathToId.has(p)) return p;
    return null;
  }

  // ---- brain state (catalogue + topics) ----
  async reloadBrain(): Promise<void> {
    this.catalogue = Catalogue.parse(await this.readBrainFile("index.md"));
    try {
      const t = JSON.parse(await this.readBrainFile("topics.json") || "{}");
      this.topics = { version: 1, topics: {}, ...t };
    } catch { this.topics = { version: 1, topics: {} }; }
    this.index.applyCatalogue(this.catalogue.entries);
    this.index.applyTopics(this.topics);
    this.cache.writeCatalogue(this.catalogue.entries.map(e => ({
      id: e.id, fileId: this.index.targetFileId(e.target), keywords: e.keywords, lineNo: e.lineNo })));
  }
  async saveTopics(): Promise<void> {
    await writeFileAtomic(join(this.brainDir, "topics.json"),
      JSON.stringify(this.topics, null, 2) + "\n");
    this.index.applyTopics(this.topics);
  }

  // ---- incremental updates (watcher, R-03.8) ----
  async rescanFile(rel: string): Promise<void> {
    if (this.excluder.file(rel)) return;
    const s = await stat(this.abs(rel)).catch(() => null);
    if (!s) { await this.removeFile(rel); return; }
    const ext = rel.includes(".") ? rel.split(".").pop()!.toLowerCase() : "";
    if (this.noteExts.has(ext)) {
      const body = await readFile(this.abs(rel), "utf8").catch(() => null);
      if (body === null) return;
      const rec = scanMarkdown(rel, body, { size: s.size, mtime: Math.floor(s.mtimeMs) });
      const id = this.cache.upsertMarkdown(rec);
      this.addRecordToIndex(rec, id);
      // brain state files ride the same watcher: index.md/topics.json edits re-apply
      if (rel === `${this.cfg.brainDir}/index.md` || rel === `${this.cfg.brainDir}/topics.json`)
        await this.reloadBrain();
      else { this.index.applyCatalogue(this.catalogue.entries); this.index.applyTopics(this.topics); }
    } else {
      this.cache.upsertOther(rel, s.size, Math.floor(s.mtimeMs),
        rel.includes(".") ? rel.split(".").pop()!.toLowerCase() : "", this.deptOf(rel));
      const cached = this.cache.loadFiles().find(f => f.relPath === rel)!;
      this.index.addFile({
        id: cached.id, relPath: rel, size: s.size, mtime: Math.floor(s.mtimeMs),
        ext: cached.ext, dept: this.deptOf(rel), fmEnd: 0,
        isIndexLike: false, isMemory: false, isBrainFile: rel.startsWith(this.cfg.brainDir),
        isConflict: /conflicted copy/i.test(rel),
        nameTokenList: [], aliasList: [], tagList: [], headingTokenList: [],
        headings: [], linksOut: [], domains: [],
      });
    }
    this.bus.emit("graph:delta", { updated: [rel] });
  }

  private addRecordToIndex(rec: ScanRecord, id: number): void {
    this.index.addFile({
      id, relPath: rec.relPath, size: rec.size, mtime: rec.mtime, ext: rec.ext,
      dept: this.deptOf(rec.relPath), fmEnd: rec.fmEnd,
      isIndexLike: rec.flags.isIndexLike, isMemory: rec.flags.isMemory,
      isBrainFile: rec.flags.isBrainFile, isConflict: /conflicted copy/i.test(rec.relPath),
      nameTokenList: rec.nameTokens, aliasList: rec.aliases, tagList: rec.tags,
      headingTokenList: [...new Set(rec.headings.flatMap(h => h.tokens))],
      headings: rec.headings.map(h => ({ level: h.level, line: h.line, text: h.text })),
      linksOut: rec.linksOut.map(l => ({ srcId: id, raw: l.raw, line: l.line,
        kind: l.kind === "wiki" ? 0 as const : 1 as const, heading: l.heading })),
      domains: rec.domains,
    });
  }

  async removeFile(rel: string): Promise<void> {
    this.cache.remove(rel);
    this.index.removeFile(rel);
    this.index.applyCatalogue(this.catalogue.entries);
    this.index.applyTopics(this.topics);
    this.bus.emit("graph:delta", { removed: [rel] });
  }

  async revalidateAll(): Promise<void> {
    await this.scan();
    await this.reloadBrain();
    this.bus.emit("graph:delta", { revalidated: true });
  }

  stats() {
    const all = this.index.all;
    const md = all.filter(f => f.ext === "md" && !f.isBrainFile);
    const memories = all.filter(f => f.isMemory);
    const links = all.reduce((n, f) => n + f.linksOut.length, 0);
    const depts = new Map<string, number>();
    for (const f of md) depts.set(f.dept, (depts.get(f.dept) ?? 0) + 1);
    return {
      vaultId: this.cfg.vaultId, name: this.cfg.name, path: this.path,
      files: md.length, allFiles: all.length, links, memories: memories.length,
      pins: this.catalogue.entries.filter(e => e.kind === "P").length,
      topics: Object.keys(this.topics.topics).length,
      cacheAge: this.cache.getMeta("lastFullScan"),
      watcher: this.watcherStatus,
      departments: [...depts.entries()].sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ name, count })),
    };
  }

  close(): void { this.cache.db.close(); }
}
