import { existsSync } from "node:fs";
import { stat } from "node:fs/promises";
import { replayJournal, journalFilePath, writeFileAtomic } from "./atomic";
import { Catalogue, parseLine, serializeLine, QUARANTINE_HEADING, type Entry } from "./catalogue";
import { entryFromNote } from "./note";
import { forget, purge, staleMemories, trashDeletedAt } from "./forget";
import type { Vault } from "../vault/vault";

export type Finding = { code: string; severity: "error" | "warn" | "info";
                        detail: string; fix?: () => Promise<void> };

async function readIndex(v: Vault): Promise<string> {
  // Normalize CRLF -> LF: the index is processed line-by-line and matched against
  // serializeLine() output (always LF). A CRLF vault (Obsidian on Windows, or a
  // core.autocrlf checkout) would otherwise leave a stray \r on each split line,
  // so quarantine/rewrite comparisons silently miss and --fix is not idempotent.
  return (await v.readBrainFile("index.md").catch(() => "")).replace(/\r\n/g, "\n");
}

// Targets are checked against the index AND the disk: mid-fix the index can be
// a step behind files the earlier fixes just wrote.
function targetExists(v: Vault, target: string): boolean {
  if (v.resolveTarget(target)) return true;
  const rel = target.endsWith(".md") ? target : `${target}.md`;
  return existsSync(v.abs(rel));
}

async function writeIndex(v: Vault, text: string): Promise<void> {
  await writeFileAtomic(v.abs("_brain/index.md"), text.endsWith("\n") ? text : text + "\n");
}

// Move raw lines out of the live section into "## quarantined" (never silently
// drop, R-02.13.3/4).
async function quarantineLines(v: Vault, rawLines: string[]): Promise<void> {
  let text = await readIndex(v);
  for (const raw of rawLines)
    text = text.split("\n").filter(l => l !== raw).join("\n");
  if (!text.toLowerCase().includes(QUARANTINE_HEADING))
    text = text.trimEnd() + `\n\n${QUARANTINE_HEADING}\n`;
  text = text.trimEnd() + "\n" + rawLines.join("\n") + "\n";
  await writeIndex(v, text);
}

// 1: pending journal -> fix = replay/rollback (R-02.5)
async function checkJournal(v: Vault): Promise<Finding[]> {
  if (!existsSync(journalFilePath(v.brainDir))) return [];
  return [{ code: "JOURNAL_PENDING", severity: "error",
    detail: "a write journal is pending: the last remember/forget/edit did not complete",
    fix: async () => { await replayJournal(v.brainDir, v.io); } }];
}

// 2: memory note without a catalogue line -> regenerate the line from frontmatter
async function checkOrphanNotes(v: Vault): Promise<Finding[]> {
  const cat = Catalogue.parse(await readIndex(v));
  const known = new Set([...cat.entries, ...cat.quarantined].map(e => e.id));
  const findings: Finding[] = [];
  for (const name of await v.listDir("_brain/memories")) {
    if (!name.endsWith(".md")) continue;
    const id = name.slice(0, -3);
    if (known.has(id)) continue;
    const notePath = `_brain/memories/${name}`;
    findings.push({ code: "ORPHAN_NOTE", severity: "error",
      detail: `${notePath} has no catalogue line`,
      fix: async () => {
        const entry = entryFromNote(await v.readFileRel(notePath), id, notePath, v.cfg.engine);
        const text = await readIndex(v);
        await writeIndex(v, text.trimEnd() + "\n" + serializeLine(entry) + "\n");
      } });
  }
  return findings;
}

// 3: catalogue line whose target is missing -> restore from trash if possible,
// else quarantine (never silently drop)
async function checkDeadLines(v: Vault): Promise<Finding[]> {
  const cat = Catalogue.parse(await readIndex(v));
  const findings: Finding[] = [];
  for (const e of cat.entries) {
    if (targetExists(v, e.target)) continue;
    const raw = serializeLine(e);
    const inTrash = e.kind === "M" &&
      (await v.listDir("_brain/.trash")).some(f => f.endsWith(`__${e.id}.md`));
    findings.push({ code: "DEAD_LINE", severity: "error",
      detail: `${e.id} points at missing target [[${e.target}]]` +
              (inTrash ? " (a trashed copy exists)" : ""),
      fix: async () => {
        if (inTrash) {
          const { restore } = await import("./forget");
          await v.rewriteIndexWithout(raw);      // restore re-appends the regenerated line
          v.catalogue.removeById(e.id);
          await restore(v, e.id);
        } else {
          await quarantineLines(v, [raw]);
        }
      } });
  }
  return findings;
}

// 4: malformed catalogue lines -> report with line numbers; --fix quarantines
async function checkMalformedLines(v: Vault): Promise<Finding[]> {
  const text = await readIndex(v);
  const lines = text.split("\n");
  const qStart = lines.findIndex(l => l.trim().toLowerCase() === QUARANTINE_HEADING);
  const live = qStart === -1 ? lines : lines.slice(0, qStart);
  const bad: Array<{ no: number; raw: string }> = [];
  live.forEach((raw, i) => {
    if (raw.startsWith("- ") && !parseLine(raw, i + 1)) bad.push({ no: i + 1, raw });
  });
  if (!bad.length) return [];
  return [{ code: "MALFORMED_LINE", severity: "error",
    detail: `malformed catalogue line(s) at ${bad.map(b => b.no).join(", ")}`,
    fix: () => quarantineLines(v, bad.map(b => b.raw)) }];
}

// 5: topics.json targets that do not exist -> move under "disabled"
async function checkTopicTargets(v: Vault): Promise<Finding[]> {
  const findings: Finding[] = [];
  const dead = Object.entries(v.topics.topics).filter(([, path]) => !targetExists(v, path));
  for (const [token, path] of dead)
    findings.push({ code: "TOPIC_TARGET_MISSING", severity: "error",
      detail: `topic "${token}" maps to missing file ${path}`,
      fix: async () => {
        delete v.topics.topics[token];
        v.topics.disabled = { ...(v.topics.disabled ?? {}), [token]: path };
        await v.saveTopics();
      } });
  return findings;
}

// 6: duplicate ids -> rename newest with suffix and update its line
async function checkDuplicateIds(v: Vault): Promise<Finding[]> {
  const cat = Catalogue.parse(await readIndex(v));
  const byId = new Map<string, Entry[]>();
  for (const e of cat.entries) byId.set(e.id, [...(byId.get(e.id) ?? []), e]);
  const findings: Finding[] = [];
  for (const [id, dupes] of byId) {
    if (dupes.length < 2) continue;
    findings.push({ code: "DUPLICATE_ID", severity: "error",
      detail: `id ${id} appears ${dupes.length} times (lines ${dupes.map(d => d.lineNo).join(", ")})`,
      fix: async () => {
        const newest = dupes[dupes.length - 1];            // later line = newer entry
        let n = 2, fresh = `${id}-${n}`;
        while (byId.has(fresh) || await v.noteExists(`_brain/memories/${fresh}.md`)) fresh = `${id}-${++n}`;
        const oldRaw = serializeLine(newest);
        const renamed: Entry = { ...newest, id: fresh };
        if (newest.kind === "M") {
          const oldNote = `${newest.target}.md`;
          const newTarget = `_brain/memories/${fresh}`;
          if (await v.noteExists(oldNote)) {
            const raw = await v.readFileRel(oldNote);
            await writeFileAtomic(v.abs(`${newTarget}.md`),
              raw.replace(new RegExp(`^id: ${id}$`, "m"), `id: ${fresh}`));
            // both dupes pointed at one file; keep it for the older entry
            if (dupes.filter(d => d.target === newest.target).length < 2)
              await v.removeRel(oldNote);
            renamed.target = newTarget;
          }
        }
        await v.replaceIndexLine(oldRaw, serializeLine(renamed));
      } });
  }
  return findings;
}

// 7: Obsidian sync conflict artifacts inside _brain/ -> report only, never auto-pick
async function checkSyncConflicts(v: Vault): Promise<Finding[]> {
  const findings: Finding[] = [];
  for (const rel of await v.walkBrain()) {
    if (!/conflicted copy/i.test(rel)) continue;
    const original = rel.replace(/ \(?conflicted copy[^)]*\)?/i, "");
    const mt = async (p: string) =>
      (await stat(v.abs(p)).catch(() => null))?.mtime.toISOString() ?? "missing";
    findings.push({ code: "SYNC_CONFLICT", severity: "warn",
      detail: `sync conflict: ${rel} (mtime ${await mt(rel)}) vs ${original} ` +
              `(mtime ${await mt(original)}) — pick one manually` });
  }
  return findings;
}

// 8: trash retention purge (only with --fix); retentionDays <= 0 = keep forever
async function checkTrashRetention(v: Vault): Promise<Finding[]> {
  const days = v.cfg.trash.retentionDays;
  if (days <= 0) return [];
  const cutoff = Date.now() - days * 86_400_000;
  const expired = (await v.listDir("_brain/.trash"))
    .filter(n => { const at = trashDeletedAt(n); return at !== null && at.getTime() <= cutoff; });
  if (!expired.length) return [];
  return [{ code: "TRASH_EXPIRED", severity: "info",
    detail: `${expired.length} trash item(s) older than ${days} days`,
    fix: async () => { await purge(v); } }];
}

// 9: stale memories (opt-in via memories.stale). "flag" reports only; "trash"
// moves them to the restorable trash with --fix. Runs AFTER retention purge so
// freshly trashed items get a full retention window before any purge.
async function checkStaleMemories(v: Vault): Promise<Finding[]> {
  const s = v.cfg.memories.stale;
  if (!s.enabled) return [];
  const stale = staleMemories(v);
  if (!stale.length) return [];
  const detail = `${stale.length} memor${stale.length === 1 ? "y" : "ies"} older than ` +
                 `${s.afterDays} days: ${stale.map(e => e.id).join(", ")}`;
  if (s.action !== "trash")
    return [{ code: "STALE_MEMORY", severity: "info",
      detail: `${detail} (flagged only — nothing is deleted)` }];
  return [{ code: "STALE_MEMORY", severity: "info",
    detail: `${detail} (action: move to trash)`,
    fix: async () => { for (const e of stale) await forget(v, e.id); } }];
}

export const CHECKS: Array<(v: Vault) => Promise<Finding[]>> = [
  checkJournal,          // 1
  checkOrphanNotes,      // 2
  checkDeadLines,        // 3
  checkMalformedLines,   // 4
  checkTopicTargets,     // 5
  checkDuplicateIds,     // 6
  checkSyncConflicts,    // 7
  checkTrashRetention,   // 8
  checkStaleMemories,    // 9
];

// Read-only without fix (R-02.14); with fix, repairs run in check order because
// later checks depend on earlier repairs (journal replay first).
export async function doctor(v: Vault, fix: boolean): Promise<Finding[]> {
  const findings: Finding[] = [];
  for (const check of CHECKS) {
    const found = await check(v);
    if (fix) for (const f of found) if (f.fix) { await f.fix(); f.detail += " [fixed]"; }
    findings.push(...found);
  }
  if (fix && findings.length) await v.revalidateAll();   // rescan: fixes wrote files
  return findings;   // CLI exits nonzero if any severity === "error" remains
}
