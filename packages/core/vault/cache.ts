import { Database } from "bun:sqlite";
import { rmSync } from "node:fs";
import type { ScanRecord } from "./scan";

export const SCHEMA_VERSION = 1;
export const DDL = `
CREATE TABLE IF NOT EXISTS files(
  id INTEGER PRIMARY KEY, relPath TEXT UNIQUE NOT NULL,
  size INTEGER, mtime INTEGER, flags INTEGER, ext TEXT, dept TEXT, fmEnd INTEGER);
CREATE TABLE IF NOT EXISTS name_tokens(token TEXT NOT NULL, fileId INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS i_nt ON name_tokens(token);
CREATE TABLE IF NOT EXISTS heading_tokens(token TEXT NOT NULL, fileId INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS i_ht ON heading_tokens(token);
CREATE TABLE IF NOT EXISTS headings(fileId INTEGER, level INTEGER, line INTEGER, text TEXT);
CREATE TABLE IF NOT EXISTS links(srcId INTEGER, dstId INTEGER, raw TEXT, line INTEGER, kind INTEGER);
CREATE INDEX IF NOT EXISTS i_links_src ON links(srcId);
CREATE TABLE IF NOT EXISTS tags(fileId INTEGER, tag TEXT);
CREATE TABLE IF NOT EXISTS catalogue(entryId TEXT PRIMARY KEY, fileId INTEGER, keywordsCsv TEXT, line INTEGER);
CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS aliases(fileId INTEGER, alias TEXT);
CREATE TABLE IF NOT EXISTS domains(fileId INTEGER, domain TEXT);
CREATE INDEX IF NOT EXISTS i_nt_f ON name_tokens(fileId);
CREATE INDEX IF NOT EXISTS i_ht_f ON heading_tokens(fileId);
CREATE INDEX IF NOT EXISTS i_hd_f ON headings(fileId);
CREATE INDEX IF NOT EXISTS i_tag_f ON tags(fileId);
CREATE INDEX IF NOT EXISTS i_al_f ON aliases(fileId);
CREATE INDEX IF NOT EXISTS i_dom_f ON domains(fileId);
`;

// Flags bitfield stored in files.flags
export const F_INDEXY = 1, F_MEMORY = 2, F_BRAIN = 4, F_CONFLICT = 8;

export function packFlags(f: { isIndexLike: boolean; isMemory: boolean; isBrainFile: boolean }, relPath: string): number {
  return (f.isIndexLike ? F_INDEXY : 0) | (f.isMemory ? F_MEMORY : 0) |
         (f.isBrainFile ? F_BRAIN : 0) | (/conflicted copy/i.test(relPath) ? F_CONFLICT : 0);
}

// Cache corruption of any kind: delete and rebuild; never error out to the user
// for cache reasons (R-03.6).
export function openCache(path: string): Database {
  try {
    const db = new Database(path, { create: true });
    // synchronous=OFF is safe here by design: the cache is disposable and any
    // corruption is answered by delete-and-rebuild (R-03.6, D-05)
    db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = OFF;");
    db.exec(DDL);
    const v = db.query("SELECT value FROM meta WHERE key='schemaVersion'").get() as { value?: string } | null;
    if (!v) {
      db.query("INSERT INTO meta(key, value) VALUES ('schemaVersion', ?)").run(String(SCHEMA_VERSION));
      return db;
    }
    if (v.value !== String(SCHEMA_VERSION)) {           // mismatch: rebuild silently (R-03.6)
      db.close();
      rmSync(path, { force: true });
      return openCache(path);
    }
    return db;
  } catch (e) {
    try { rmSync(path, { force: true }); } catch { /* best effort */ }
    const db = new Database(path, { create: true });
    db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = OFF;");
    db.exec(DDL);
    db.query("INSERT OR REPLACE INTO meta(key, value) VALUES ('schemaVersion', ?)").run(String(SCHEMA_VERSION));
    return db;
  }
}

export type CachedFile = {
  id: number; relPath: string; size: number; mtime: number;
  flags: number; ext: string; dept: string; fmEnd: number;
};

// All writes for one file in one transaction; the cache is disposable, the
// vault is truth, so speed beats durability here.
export class CacheStore {
  constructor(public db: Database) {}

  loadFiles(): CachedFile[] {
    return (this.db.query("SELECT id, relPath, size, mtime, flags, ext, dept, fmEnd FROM files")
      .values() as Array<[number, string, number, number, number, string, string, number]>)
      .map(([id, relPath, size, mtime, flags, ext, dept, fmEnd]) =>
        ({ id, relPath, size, mtime, flags, ext, dept, fmEnd }));
  }
  loadPairs(table: string, a: string, b: string): Array<[string, number]> {
    return this.db.query(`SELECT ${a}, ${b} FROM ${table}`).values() as Array<[string, number]>;
  }
  loadHeadings(): Array<{ fileId: number; level: number; line: number; text: string }> {
    return (this.db.query("SELECT fileId, level, line, text FROM headings")
      .values() as Array<[number, number, number, string]>)
      .map(([fileId, level, line, text]) => ({ fileId, level, line, text }));
  }
  loadLinks(): Array<{ srcId: number; raw: string; line: number; kind: number }> {
    return (this.db.query("SELECT srcId, raw, line, kind FROM links")
      .values() as Array<[number, string, number, number]>)
      .map(([srcId, raw, line, kind]) => ({ srcId, raw, line, kind }));
  }

  // Chunked multi-row INSERT: the cold-scan path writes ~500k token rows; one
  // statement per row costs seconds, 800 rows per statement costs almost nothing.
  private bulkInsert(table: string, cols: string[], rows: Array<Array<string | number | null>>): void {
    const CHUNK = 800;
    for (let i = 0; i < rows.length; i += CHUNK) {
      const slice = rows.slice(i, i + CHUNK);
      const placeholders = slice.map(() => `(${cols.map(() => "?").join(",")})`).join(",");
      this.db.query(`INSERT INTO ${table}(${cols.join(",")}) VALUES ${placeholders}`)
        .run(...slice.flat() as never[]);
    }
  }

  // Bulk path for scan(): one transaction, batched inserts (R-03.5 cold budget).
  batchUpsertMarkdown(recs: ScanRecord[]): void {
    const nameRows: Array<[string, number]> = [];
    const headTokRows: Array<[string, number]> = [];
    const headRows: Array<[number, number, number, string]> = [];
    const linkRows: Array<[number, null, string, number, number]> = [];
    const tagRows: Array<[number, string]> = [];
    const aliasRows: Array<[number, string]> = [];
    const domainRows: Array<[number, string]> = [];
    const tx = this.db.transaction(() => {
      const sel = this.db.query("SELECT id FROM files WHERE relPath = ?");
      const upd = this.db.query("UPDATE files SET size=?, mtime=?, flags=?, ext=?, dept=?, fmEnd=? WHERE id=?");
      const ins = this.db.query("INSERT INTO files(relPath, size, mtime, flags, ext, dept, fmEnd) VALUES (?,?,?,?,?,?,?)");
      for (const rec of recs) {
        const flags = packFlags(rec.flags, rec.relPath);
        const existing = sel.get(rec.relPath) as { id: number } | null;
        let id: number;
        if (existing) {
          id = existing.id;
          upd.run(rec.size, rec.mtime, flags, rec.ext, rec.dept, rec.fmEnd, id);
          for (const t of ["name_tokens", "heading_tokens", "headings", "tags", "aliases", "domains"])
            this.db.query(`DELETE FROM ${t} WHERE fileId=?`).run(id);
          this.db.query("DELETE FROM links WHERE srcId=?").run(id);
        } else {
          ins.run(rec.relPath, rec.size, rec.mtime, flags, rec.ext, rec.dept, rec.fmEnd);
          id = (sel.get(rec.relPath) as { id: number }).id;
        }
        for (const t of new Set([...rec.nameTokens,
            ...rec.aliases.flatMap(a => a.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean))]))
          nameRows.push([t, id]);
        for (const t of new Set(rec.headings.flatMap(h => h.tokens))) headTokRows.push([t, id]);
        for (const h of rec.headings) headRows.push([id, h.level, h.line, h.text]);
        for (const l of rec.linksOut) linkRows.push([id, null, l.raw, l.line, l.kind === "wiki" ? 0 : 1]);
        for (const t of rec.tags) tagRows.push([id, t]);
        for (const a of rec.aliases) aliasRows.push([id, a]);
        for (const d of rec.domains) domainRows.push([id, d]);
      }
      this.bulkInsert("name_tokens", ["token", "fileId"], nameRows);
      this.bulkInsert("heading_tokens", ["token", "fileId"], headTokRows);
      this.bulkInsert("headings", ["fileId", "level", "line", "text"], headRows);
      this.bulkInsert("links", ["srcId", "dstId", "raw", "line", "kind"], linkRows);
      this.bulkInsert("tags", ["fileId", "tag"], tagRows);
      this.bulkInsert("aliases", ["fileId", "alias"], aliasRows);
      this.bulkInsert("domains", ["fileId", "domain"], domainRows);
    });
    tx();
  }

  upsertMarkdown(rec: ScanRecord): number {
    const db = this.db;
    const tx = db.transaction(() => {
      const existing = db.query("SELECT id FROM files WHERE relPath = ?").get(rec.relPath) as { id: number } | null;
      let id: number;
      const flags = packFlags(rec.flags, rec.relPath);
      if (existing) {
        id = existing.id;
        db.query("UPDATE files SET size=?, mtime=?, flags=?, ext=?, dept=?, fmEnd=? WHERE id=?")
          .run(rec.size, rec.mtime, flags, rec.ext, rec.dept, rec.fmEnd, id);
        for (const t of ["name_tokens", "heading_tokens", "headings", "tags", "aliases", "domains"])
          db.query(`DELETE FROM ${t} WHERE fileId=?`).run(id);
        db.query("DELETE FROM links WHERE srcId=?").run(id);
      } else {
        db.query("INSERT INTO files(relPath, size, mtime, flags, ext, dept, fmEnd) VALUES (?,?,?,?,?,?,?)")
          .run(rec.relPath, rec.size, rec.mtime, flags, rec.ext, rec.dept, rec.fmEnd);
        id = (db.query("SELECT id FROM files WHERE relPath=?").get(rec.relPath) as { id: number }).id;
      }
      const nt = db.query("INSERT INTO name_tokens(token, fileId) VALUES (?,?)");
      for (const t of new Set([...rec.nameTokens, ...rec.aliases.flatMap(a => a.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean))]))
        nt.run(t, id);
      const ht = db.query("INSERT INTO heading_tokens(token, fileId) VALUES (?,?)");
      for (const t of new Set(rec.headings.flatMap(h => h.tokens))) ht.run(t, id);
      const hd = db.query("INSERT INTO headings(fileId, level, line, text) VALUES (?,?,?,?)");
      for (const h of rec.headings) hd.run(id, h.level, h.line, h.text);
      const lk = db.query("INSERT INTO links(srcId, dstId, raw, line, kind) VALUES (?,?,?,?,?)");
      for (const l of rec.linksOut) lk.run(id, null, l.raw, l.line, l.kind === "wiki" ? 0 : 1);
      const tg = db.query("INSERT INTO tags(fileId, tag) VALUES (?,?)");
      for (const t of rec.tags) tg.run(id, t);
      const al = db.query("INSERT INTO aliases(fileId, alias) VALUES (?,?)");
      for (const a of rec.aliases) al.run(id, a);
      const dm = db.query("INSERT INTO domains(fileId, domain) VALUES (?,?)");
      for (const d of rec.domains) dm.run(id, d);
      return id;
    });
    return tx() as number;
  }

  upsertOther(relPath: string, size: number, mtime: number, ext: string, dept: string): number {
    const existing = this.db.query("SELECT id FROM files WHERE relPath = ?").get(relPath) as { id: number } | null;
    if (existing) {
      this.db.query("UPDATE files SET size=?, mtime=?, ext=?, dept=? WHERE id=?")
        .run(size, mtime, ext, dept, existing.id);
      return existing.id;
    }
    this.db.query("INSERT INTO files(relPath, size, mtime, flags, ext, dept, fmEnd) VALUES (?,?,?,0,?,?,0)")
      .run(relPath, size, mtime, ext, dept);
    return (this.db.query("SELECT id FROM files WHERE relPath=?").get(relPath) as { id: number }).id;
  }

  remove(relPath: string): void {
    const row = this.db.query("SELECT id FROM files WHERE relPath=?").get(relPath) as { id: number } | null;
    if (!row) return;
    const tx = this.db.transaction(() => {
      for (const t of ["name_tokens", "heading_tokens", "headings", "tags", "aliases", "domains"])
        this.db.query(`DELETE FROM ${t} WHERE fileId=?`).run(row.id);
      this.db.query("DELETE FROM links WHERE srcId=?").run(row.id);
      this.db.query("DELETE FROM files WHERE id=?").run(row.id);
    });
    tx();
  }

  writeCatalogue(entries: Array<{ id: string; fileId: number | null; keywords: string[]; lineNo: number }>): void {
    const tx = this.db.transaction(() => {
      this.db.query("DELETE FROM catalogue").run();
      const ins = this.db.query("INSERT OR REPLACE INTO catalogue(entryId, fileId, keywordsCsv, line) VALUES (?,?,?,?)");
      for (const e of entries) ins.run(e.id, e.fileId, e.keywords.join(","), e.lineNo);
    });
    tx();
  }

  setMeta(key: string, value: string): void {
    this.db.query("INSERT OR REPLACE INTO meta(key, value) VALUES (?,?)").run(key, value);
  }
  getMeta(key: string): string | null {
    const r = this.db.query("SELECT value FROM meta WHERE key=?").get(key) as { value: string } | null;
    return r?.value ?? null;
  }
  transaction(fn: () => void): void { this.db.transaction(fn)(); }
}
