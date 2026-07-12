import { Glob } from "bun";

// Exclusion matcher over vault-relative paths (forward slashes). Also answers
// whether a whole directory can be pruned during the walk.
export function makeExcluder(patterns: string[]) {
  const globs = patterns.map(p => new Glob(p));
  const test = (rel: string) => globs.some(g => g.match(rel));
  return {
    file: (rel: string) => test(rel),
    // A directory is prunable when a probe file inside it would be excluded by
    // a directory-wide pattern (e.g. ".git/**"). Content-specific patterns like
    // "**/*.excalidraw.md" never prune, which is correct.
    dir: (rel: string) => patterns.some(p =>
      p.endsWith("/**") && (rel === p.slice(0, -3) || rel.startsWith(p.slice(0, -3) + "/"))),
  };
}
