import type { EngineConfig } from "../vault/config";

export const DEFAULT_STOPLIST: readonly string[] = [
  "a","an","the","is","are","was","were","be","been","do","does","did",
  "we","i","you","they","it","this","that","these","those","which","what",
  "who","when","where","why","how","use","using","used","my","our","your",
  "of","in","on","at","to","for","with","and","or","not","one","thing",
]; // Appendix A verbatim (the PRD prose says 45; the normative list carries 46 and the code is normative)

export function effectiveStoplist(cfg: EngineConfig): Set<string> {
  const s = new Set(DEFAULT_STOPLIST);
  for (const w of cfg.stoplist?.add ?? []) s.add(w.toLowerCase());
  for (const w of cfg.stoplist?.remove ?? []) s.delete(w.toLowerCase());
  return s;
}

// The one tokenizer. Used for questions, filenames, headings, catalogue keywords,
// and line matching. Whole tokens only; nothing in the engine may use substring
// matching against text (the one/Done rule, R-01.5).
export function tokenize(text: string): string[] {
  return text.normalize("NFC").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}

export function words(question: string, cfg: EngineConfig): string[] {
  const stop = effectiveStoplist(cfg);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const t of tokenize(question)) {
    if (stop.has(t) || seen.has(t)) continue;
    seen.add(t);
    out.push(t);
  }
  return out;
}
