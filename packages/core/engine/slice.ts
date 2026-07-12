import { tokenize } from "./words";
export type Heading = { level: number; line: number; text: string; tokens: string[] };
export type Slice = { startLine: number; endLine: number; heading?: string; text: string };

const hits = (tokens: string[], kw: Set<string>) =>
  tokens.reduce((n, t) => n + (kw.has(t) ? 1 : 0), 0);

export function sliceOf(lines: string[], headings: Heading[], fmEnd: number,
                        keywords: string[], cfg: { sectionLines: number;
                        fallbackBefore: number; fallbackAfter: number }): Slice {
  const kw = new Set(keywords);
  let best: Heading | undefined, bestHits = 0;
  for (const h of headings) {
    const n = hits(h.tokens, kw);
    if (n > bestHits) { best = h; bestHits = n; }
  }
  let startLine: number, endLine: number, heading: string | undefined;
  if (best) {
    const next = headings.find(h => h.line > best!.line && h.level <= best!.level);
    endLine = Math.min(next ? next.line - 1 : lines.length,
                       best.line + cfg.sectionLines - 1);
    startLine = best.line;
    heading = best.text;
  } else {
    let denseLine = fmEnd + 1, denseHits = 0;
    for (let i = fmEnd; i < lines.length; i++) {
      const n = hits(tokenize(lines[i]), kw);       // whole tokens, one/Done safe
      if (n > denseHits) { denseHits = n; denseLine = i + 1; }
    }
    startLine = Math.max(1, denseLine - cfg.fallbackBefore);
    endLine = Math.min(lines.length, denseLine + cfg.fallbackAfter);
  }
  return { startLine, endLine, heading,
           text: lines.slice(startLine - 1, endLine).join("\n") };
}
