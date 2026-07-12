import { tokenize } from "../engine/words";
import { writeFileAtomic, journaled } from "./atomic";
import { serializeLine, parseLine } from "./catalogue";
import { deriveKeywords, firstSentence } from "./note";
import type { Vault } from "../vault/vault";

const stamp = (d: Date) =>
  d.toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15); // YYYYMMDD-HHMMSS
export const slug = (s: string) =>
  tokenize(s).join("-").slice(0, 40).replace(/-+$/, "") || "note";

export type RememberOpts = { title?: string; topics?: string[]; source: "cli" | "mcp" | "ui" };

export async function remember(v: Vault, text: string,
    opts: RememberOpts): Promise<{ id: string; notePath: string; line: string }> {
  const now = new Date();
  const title = opts.title ?? text.split(/\s+/).slice(0, 8).join(" ");
  let id = `M-${stamp(now)}-${slug(title)}`;
  for (let n = 2; await v.noteExists(`_brain/memories/${id}.md`); n++)      // collision suffix
    id = `M-${stamp(now)}-${slug(title)}-${n}`;
  const notePath = `_brain/memories/${id}.md`;
  const topics = (opts.topics ?? []).map(t => t.toLowerCase());
  const keywords = deriveKeywords(topics, title, v.cfg.engine);

  const note = ["---", `id: ${id}`, `topics: [${topics.join(", ")}]`,
    `created: ${now.toISOString()}`, `source: ${opts.source}`, "---",
    `# ${title}`, "", text, ""].join("\n");
  const line = serializeLine({ id, kind: "M", keywords,
    description: firstSentence(text), target: notePath.slice(0, -3) });

  await v.withLock(async () => {                       // per-vault mutex in ~/.cortextra/locks
    const index = await v.readBrainFile("index.md");
    await journaled(v.brainDir, { op: "remember", id, notePath, line }, [
      () => writeFileAtomic(v.abs(notePath), note),
      () => writeFileAtomic(v.abs("_brain/index.md"), index.trimEnd() + "\n" + line + "\n"),
    ]);
  });
  v.catalogue.add(parseLine(line, -1)!);
  v.index.applyMemoryAdded(id, notePath, keywords);    // in-memory + sqlite patch, no rescan
  v.bus.emit("graph:delta", { added: [notePath] });
  return { id, notePath, line };
}
