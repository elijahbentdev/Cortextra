import { open, rename, rm, readFile, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";

export async function writeFileAtomic(dest: string, data: string): Promise<void> {
  await mkdir(dirname(dest), { recursive: true });
  const tmp = `${dest}.tmp-${process.pid}-${Date.now()}`;
  const fh = await open(tmp, "w");
  try { await fh.writeFile(data, "utf8"); await fh.sync(); }
  finally { await fh.close(); }
  await rename(tmp, dest);                       // atomic on POSIX and NTFS same-volume
}

export type Journal =
  | { op: "remember"; id: string; notePath: string; line: string }
  | { op: "forget";   id: string; notePath: string; trashPath: string; line: string }
  | { op: "edit";     id: string; notePath: string; oldLine: string; newLine: string };

const journalPath = (brainDir: string) => join(brainDir, ".journal");

// The IO surface replayJournal repairs through; the Vault implements it.
export interface BrainIO {
  noteExists(notePath: string): Promise<boolean>;
  trashExists(trashPath: string): Promise<boolean>;
  ensureCatalogueLine(line: string): Promise<void>;
  removeCatalogueLine(line: string): Promise<void>;
  replaceCatalogueLine(oldLine: string, newLine: string): Promise<void>;
  catalogueHasLine(line: string): Promise<boolean>;
}

// Write intent, run steps, clear intent. Crash anywhere: replayJournal repairs.
export async function journaled(brainDir: string, intent: Journal,
                                steps: Array<() => Promise<void>>): Promise<void> {
  await writeFileAtomic(journalPath(brainDir), JSON.stringify(intent));
  for (const step of steps) await step();
  await rm(journalPath(brainDir));
}

// Called on daemon start and by doctor. Idempotent: completes the recorded intent
// forward (both artifacts end up present) or, if the note never landed, removes
// the dangling line. Never guesses beyond the recorded intent.
export async function replayJournal(brainDir: string, io: BrainIO): Promise<Journal | null> {
  const raw = await readFile(journalPath(brainDir), "utf8").catch(() => null);
  if (raw === null) return null;
  const j = JSON.parse(raw) as Journal;
  switch (j.op) {
    case "remember":
      if (await io.noteExists(j.notePath)) await io.ensureCatalogueLine(j.line);
      else await io.removeCatalogueLine(j.line);
      break;
    case "forget":
      if (await io.trashExists(j.trashPath)) await io.removeCatalogueLine(j.line);
      else if (await io.noteExists(j.notePath)) await io.ensureCatalogueLine(j.line); // roll back
      break;
    case "edit":
      if (await io.catalogueHasLine(j.newLine)) break;      // completed
      await io.replaceCatalogueLine(j.oldLine, j.newLine);  // finish forward
      break;
  }
  await rm(journalPath(brainDir));
  return j;
}

export const journalFilePath = journalPath;
