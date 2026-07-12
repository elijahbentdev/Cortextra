import { parse as parseYaml } from "yaml";
import { tokenize } from "../engine/words";

const FM       = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;
const HEADING  = /^(#{1,6})\s+(.+?)\s*$/;
const WIKILINK = /\[\[([^\]|#]+)(#[^\]|]+)?(?:\|[^\]]+)?\]\]/g;
const MDLINK   = /\[[^\]]*\]\((\.{0,2}\/?[^)\s]+?\.md)(?:#[^)]+)?\)/g;
const TAG      = /(^|\s)#([a-z0-9][\w/-]*)/gi;
const DOMAIN   = /https?:\/\/([^\/\s)"'<>]+)/g;
const INDEXY   = new Set(["index", "home", "readme", "moc", "map of content"]);

export type ScanRecord = {
  relPath: string; size: number; mtime: number; ext: string; dept: string;
  nameTokens: string[]; aliases: string[]; tags: string[];
  headings: Array<{ level: number; line: number; text: string; tokens: string[] }>;
  linksOut: Array<{ raw: string; line: number; kind: "wiki" | "md"; heading?: string }>;
  domains: string[]; fmEnd: number;
  flags: { isIndexLike: boolean; isMemory: boolean; isBrainFile: boolean };
};

export function scanMarkdown(relPath: string, body: string, stat: { size: number; mtime: number }): ScanRecord {
  let fmEnd = 0;
  let aliases: string[] = [], fmTags: string[] = [];
  const fm = FM.exec(body);
  if (fm) {
    fmEnd = body.slice(0, fm[0].length).split("\n").length - 1;
    try {
      const y = parseYaml(fm[1]) ?? {};
      aliases = [y.aliases ?? []].flat().map(String);
      fmTags  = [y.tags ?? []].flat().map(String);
    } catch { /* malformed yaml: skip frontmatter, log once, never fail the scan */ }
  }
  const lines = body.split("\n");
  const headings: ScanRecord["headings"] = [];
  const linksOut: ScanRecord["linksOut"] = [];
  const tags = new Set(fmTags.flatMap(t => t.split("/")));
  const domains = new Set<string>();

  for (let i = fmEnd; i < lines.length; i++) {
    const ln = lines[i];
    const h = HEADING.exec(ln);
    if (h) headings.push({ level: h[1].length, line: i + 1, text: h[2], tokens: tokenize(h[2]) });
    for (const m of ln.matchAll(WIKILINK))
      linksOut.push({ raw: m[1], line: i + 1, kind: "wiki", heading: m[2]?.slice(1) });
    for (const m of ln.matchAll(MDLINK))
      linksOut.push({ raw: m[1], line: i + 1, kind: "md" });
    for (const m of ln.matchAll(TAG)) for (const part of m[2].split("/")) tags.add(part.toLowerCase());
    for (const m of ln.matchAll(DOMAIN)) domains.add(m[1].toLowerCase());
  }
  // Works for any plain-text note extension (indexing.extensions), not just .md:
  // headings/links/tags simply come up empty for files that don't use them.
  const name = relPath.split("/").pop()!;
  const base = name.replace(/\.[^./]+$/, "");
  const ext = name.includes(".") ? name.split(".").pop()!.toLowerCase() : "md";
  return {
    relPath, size: stat.size, mtime: stat.mtime, ext,
    dept: relPath.includes("/") ? relPath.split("/")[0] : "Root",
    nameTokens: tokenize(base), aliases, tags: [...tags],
    headings, linksOut, domains: [...domains], fmEnd,
    flags: {
      isIndexLike: INDEXY.has(base.toLowerCase()) || tags.has("moc"),
      isMemory: relPath.startsWith("_brain/memories/"),
      isBrainFile: relPath.startsWith("_brain/"),
    },
  };
}
