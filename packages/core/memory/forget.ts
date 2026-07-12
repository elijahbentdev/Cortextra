import { journaled, writeFileAtomic } from "./atomic";
import { slug } from "./remember";
import { serializeLine, parseLine, type Entry } from "./catalogue";
import { parseMemoryNote, renderMemoryNote, lineFromNote, deriveKeywords, firstSentence } from "./note";
import type { Vault } from "../vault/vault";

export class MemErr extends Error {
  constructor(public code: "E_NOT_FOUND" | "E_NOT_IN_TRASH" | "E_BAD_MERGE", detail?: string) {
    super(detail ? `${code}: ${detail}` : code);
  }
}

export async function forget(v: Vault, id: string): Promise<{ trashPath: string }> {
  const entry = v.catalogue.byId(id);
  if (!entry || entry.kind !== "M") throw new MemErr("E_NOT_FOUND", id);
  const notePath = `${entry.target}.md`;
  const trashPath = `_brain/.trash/${new Date().toISOString().replace(/[:.]/g, "-")}__${id}.md`;
  const line = serializeLine(entry);
  await v.withLock(() =>
    journaled(v.brainDir, { op: "forget", id, notePath, trashPath, line }, [
      () => v.move(notePath, trashPath),               // rename, same volume, atomic
      () => v.rewriteIndexWithout(line),               // writeFileAtomic underneath
    ]));
  v.catalogue.removeById(id);
  v.index.applyMemoryRemoved(id, notePath);
  v.bus.emit("graph:delta", { removed: [notePath] });
  return { trashPath };
}

// restore(id): find newest trash file for id, reverse both steps through the same journal.
export async function restore(v: Vault, id: string): Promise<{ notePath: string }> {
  const names = (await v.listDir("_brain/.trash")).filter(f => f.endsWith(`__${id}.md`)).sort();
  const newest = names.at(-1);
  if (!newest) throw new MemErr("E_NOT_IN_TRASH", id);
  const trashPath = `_brain/.trash/${newest}`;
  const notePath = `_brain/memories/${id}.md`;
  const line = lineFromNote(await v.readFileRel(trashPath), id, notePath, v.cfg.engine);
  await v.withLock(async () => {
    const index = await v.readBrainFile("index.md");
    await journaled(v.brainDir, { op: "remember", id, notePath, line }, [
      () => v.move(trashPath, notePath),
      () => writeFileAtomic(v.abs("_brain/index.md"), index.trimEnd() + "\n" + line + "\n"),
    ]);
  });
  const e = parseLine(line, -1)!;
  v.catalogue.add(e);
  v.index.applyMemoryAdded(id, notePath, e.keywords);
  v.bus.emit("graph:delta", { added: [notePath] });
  return { notePath };
}

const TRASH_NAME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z__(.+)\.md$/;

export function trashDeletedAt(name: string): Date | null {
  const m = TRASH_NAME.exec(name);
  if (!m) return null;
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6], +m[7]));
}

// purge: hard-delete trash items past retention (R-02.9). No journal needed:
// deleting an already-forgotten note has no paired index line.
// retentionDays <= 0 in config means keep trash forever; an explicit
// olderThanDays argument (e.g. "Empty trash now" passes 0) still applies.
export async function purge(v: Vault, olderThanDays?: number): Promise<string[]> {
  const days = olderThanDays ?? v.cfg.trash.retentionDays;
  if (olderThanDays === undefined && days <= 0) return [];
  const cutoff = Date.now() - days * 86_400_000;
  const gone: string[] = [];
  for (const name of await v.listDir("_brain/.trash")) {
    const at = trashDeletedAt(name);
    if (at && at.getTime() <= cutoff) {
      await v.removeRel(`_brain/.trash/${name}`);
      gone.push(name);
    }
  }
  return gone;
}

// Memory ids embed their creation stamp (M-YYYYMMDD-HHMMSS-slug), which
// survives edits, merges and restores — so staleness needs no file reads.
const ID_STAMP = /^M-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})/;
export function memoryCreatedAt(id: string): Date | null {
  const m = ID_STAMP.exec(id);
  if (!m) return null;
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]));
}

// Opt-in staleness: memories (never pins) older than memories.stale.afterDays.
// Pure query — flagging/trashing is the caller's decision (UI badge, doctor).
export function staleMemories(v: Vault, asOf = Date.now()): Entry[] {
  const s = v.cfg.memories?.stale;
  if (!s?.enabled || !(s.afterDays > 0)) return [];
  const cutoff = asOf - s.afterDays * 86_400_000;
  return v.catalogue.entries.filter(e => {
    if (e.kind !== "M") return false;
    const at = memoryCreatedAt(e.id);
    return at !== null && at.getTime() <= cutoff;
  });
}

export type EditPatch = { title?: string; text?: string; topics?: string[] };

// edit(id, patch): rewrite note body/frontmatter and regenerate the catalogue
// line atomically (R-02.10).
export async function edit(v: Vault, id: string, patch: EditPatch): Promise<{ line: string }> {
  const entry = v.catalogue.byId(id);
  if (!entry || entry.kind !== "M") throw new MemErr("E_NOT_FOUND", id);
  const notePath = `${entry.target}.md`;
  const old = parseMemoryNote(await v.readFileRel(notePath));
  const next = {
    id,
    topics: (patch.topics ?? old.topics).map(t => t.toLowerCase()),
    created: old.created ?? new Date().toISOString(),
    source: old.source ?? "ui",
    title: patch.title ?? old.title,
    body: patch.text ?? old.body,
    mergedFrom: old.mergedFrom,
  };
  const note = renderMemoryNote(next);
  const keywords = deriveKeywords(next.topics, next.title, v.cfg.engine);
  const oldLine = serializeLine(entry);
  const newLine = serializeLine({ id, kind: "M", keywords,
    description: firstSentence(next.body || next.title), target: entry.target });
  await v.withLock(() =>
    journaled(v.brainDir, { op: "edit", id, notePath, oldLine, newLine }, [
      () => writeFileAtomic(v.abs(notePath), note),
      () => v.replaceIndexLine(oldLine, newLine),
    ]));
  const e = parseLine(newLine, -1)!;
  v.catalogue.replace(e);
  v.index.applyMemoryRemoved(id, notePath);
  v.index.applyMemoryAdded(id, notePath, keywords);
  v.bus.emit("graph:delta", { updated: [notePath] });
  return { line: newLine };
}

// merge(idA, idB): concatenate bodies under A, union topics, forget B, record
// merged_from (R-02.10).
export async function merge(v: Vault, idA: string, idB: string): Promise<{ id: string }> {
  if (idA === idB) throw new MemErr("E_BAD_MERGE", "cannot merge a memory into itself");
  const a = v.catalogue.byId(idA), b = v.catalogue.byId(idB);
  if (!a || a.kind !== "M") throw new MemErr("E_NOT_FOUND", idA);
  if (!b || b.kind !== "M") throw new MemErr("E_NOT_FOUND", idB);
  const noteA = parseMemoryNote(await v.readFileRel(`${a.target}.md`));
  const noteB = parseMemoryNote(await v.readFileRel(`${b.target}.md`));
  await edit(v, idA, {
    text: `${noteA.body}\n\n${noteB.body}`.trim(),
    topics: [...new Set([...noteA.topics, ...noteB.topics])],
  });
  // record provenance in A's frontmatter
  const raw = parseMemoryNote(await v.readFileRel(`${a.target}.md`));
  await writeFileAtomic(v.abs(`${a.target}.md`), renderMemoryNote({
    id: idA, topics: raw.topics, created: raw.created ?? new Date().toISOString(),
    source: raw.source ?? "ui", title: raw.title, body: raw.body,
    mergedFrom: [...new Set([...(raw.mergedFrom ?? []), idB])],
  }));
  await forget(v, idB);
  return { id: idA };
}

export type Proposal = { path: string; line: string; backlinks: number };

// pin(path, description, keywords?) adds a P- catalogue line for an existing
// vault note (R-02.11). Single atomic index rewrite: no journal needed.
export async function pin(v: Vault, path: string, description: string,
                          keywords?: string[]): Promise<{ id: string; line: string }> {
  const rel = path.replace(/\\/g, "/").replace(/\.md$/i, "");
  const base = rel.split("/").pop()!;
  const id = `P-${slug(base)}`;
  if (v.catalogue.byId(id)) return { id, line: serializeLine(v.catalogue.byId(id)!) };
  const topicTokens = Object.entries(v.topics.topics)
    .filter(([, p]) => p.replace(/\.md$/i, "") === rel).map(([t]) => t);
  const kw = keywords?.length ? keywords.map(k => k.toLowerCase())
    : deriveKeywords(topicTokens, base, v.cfg.engine);
  const line = serializeLine({ id, kind: "P", keywords: kw, description, target: rel });
  await v.withLock(async () => {
    const index = await v.readBrainFile("index.md");
    await writeFileAtomic(v.abs("_brain/index.md"), index.trimEnd() + "\n" + line + "\n");
  });
  const e = parseLine(line, -1)!;
  v.catalogue.add(e);
  v.index.applyCatalogueEntry(e);
  v.bus.emit("graph:delta", { updated: [`${rel}.md`] });
  return { id, line };
}

export async function unpin(v: Vault, pathOrId: string): Promise<void> {
  const rel = pathOrId.replace(/\\/g, "/").replace(/\.md$/i, "");
  const entry = v.catalogue.byId(pathOrId) ??
    v.catalogue.entries.find(e => e.kind === "P" && e.target === rel);
  if (!entry || entry.kind !== "P") throw new MemErr("E_NOT_FOUND", pathOrId);
  await v.withLock(() => v.rewriteIndexWithout(serializeLine(entry)));
  v.catalogue.removeById(entry.id);
  v.index.removeCatalogueEntry(entry.id);
  v.bus.emit("graph:delta", { updated: [`${entry.target}.md`] });
}

// R-02.12: propose pin lines for high-degree notes; write only on confirmation.
export function bootstrapProposals(v: Vault, topN = 20): Proposal[] {
  const counts = v.index.backlinkCounts();
  const pinned = new Set(v.catalogue.entries.filter(e => e.kind === "P").map(e => e.target));
  return [...counts.entries()]
    .filter(([path]) => !path.startsWith("_brain/") && path.endsWith(".md"))
    .filter(([path]) => !pinned.has(path.replace(/\.md$/i, "")))
    .sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))
    .slice(0, topN)
    .map(([path, backlinks]) => {
      const rel = path.replace(/\.md$/i, "");
      const base = rel.split("/").pop()!;
      return {
        path, backlinks,
        line: serializeLine({ id: `P-${slug(base)}`, kind: "P",
          keywords: deriveKeywords([], base, v.cfg.engine),
          description: `Pinned: ${base} (${backlinks} backlinks)`, target: rel }),
      };
    });
}
