export interface ResolveIndex {
  byRelPath(p: string): boolean;
  byBasename(key: string): string[];
  byAlias(key: string): string[];
}

// R-03.9: the exact Obsidian "shortest path when possible" ladder.
export function resolveWikilink(linkText: string, fromPath: string, ix: ResolveIndex): string | null {
  const name = linkText.trim();
  if (name.includes("/")) {                                     // explicit path form
    const p = name.toLowerCase().endsWith(".md") ? name : `${name}.md`;
    return ix.byRelPath(p) ? p : null;
  }
  const key = name.toLowerCase().replace(/\.md$/i, "");
  const cands = ix.byBasename(key).length ? ix.byBasename(key) : ix.byAlias(key);
  if (cands.length === 0) return null;                          // dangling: ghost node
  if (cands.length === 1) return cands[0];
  const dir = fromPath.includes("/") ? fromPath.slice(0, fromPath.lastIndexOf("/")) : "";
  const depth = (p: string) => p.split("/").length;
  return [...cands].sort((a, b) =>
    Number(b.startsWith(dir + "/")) - Number(a.startsWith(dir + "/")) ||  // same folder first
    depth(a) - depth(b) ||                                                // then shallower
    a.localeCompare(b))[0];                                               // then lexicographic
}
