import { tokenize } from "./words";
import type { Heading } from "./slice";

const WIKI  = /\[\[([^\]|#]+)(#[^\]|]+)?(?:\|[^\]]+)?\]\]/g;
const MDMD  = /\[[^\]]*\]\((\.{0,2}\/?[^)\s]+?\.md)(#[^)]+)?\)/g;
const INDEXY = new Set(["index", "home", "readme", "moc", "map of content"]);

export type Pointer = { rawLink: string; target: string; heading?: string };
type Resolver = (linkText: string, fromPath: string) => string | null; // PRD-03 R-03.14

export function detectPointer(sliceText: string, fromPath: string,
                              cfg: { proseThreshold: number },
                              resolve: Resolver,
                              isIndexLike: (path: string) => boolean): Pointer | null {
  const prose = sliceText
    .replace(WIKI, "").replace(MDMD, "")
    .replace(/^#+ .*$/gm, "")
    .trim();
  if (prose.length >= cfg.proseThreshold) return null;   // the section contains, it does not point

  for (const m of sliceText.matchAll(new RegExp(`${WIKI.source}|${MDMD.source}`, "g"))) {
    const linkText = m[1] ?? m[3];
    const heading  = (m[2] ?? m[4])?.slice(1);
    const target = resolve(linkText, fromPath);
    if (!target) continue;                                          // dangling: skip
    const base = target.split("/").pop()!.replace(/\.md$/i, "").toLowerCase();
    if (INDEXY.has(base) || target === "_brain/index.md" || isIndexLike(target)) continue;
    return { rawLink: m[0], target, heading };
  }
  return null;
}

// The hop (exactly one, ever). H1 is banned as a landing spot: filter level >= 2.
export function landIn(headings: Heading[], keywords: string[],
                       explicit?: string): Heading | undefined {
  const kw = new Set(keywords);
  const eligible = headings.filter(h => h.level >= 2);
  if (explicit) {
    const want = tokenize(explicit).join(" ");
    const hit = eligible.find(h => h.tokens.join(" ") === want);
    if (hit) return hit;
  }
  let best: Heading | undefined, bestHits = 0;
  for (const h of eligible) {
    const n = h.tokens.reduce((c, t) => c + (kw.has(t) ? 1 : 0), 0);
    if (n > bestHits) { best = h; bestHits = n; }
  }
  return best ?? eligible[0];
}
