import { receipt as sharedReceipt, type Bill } from "@cortextra/shared/receipt";
import type { RecallResult } from "@cortextra/core/engine/types";

export const receipt = (b: Bill): string => sharedReceipt(b);

export const out = (s: string): void => { console.log(s); };
export const err = (s: string): void => { console.error(s); };

export function renderSuggestions(r: RecallResult): void {
  if (r.error === "E_NO_KEYWORDS") {
    err(`no keywords survived the stop list (binned: ${r.stripped?.join(", ") ?? ""})`);
    return;
  }
  err(`no confident match (top score below the floor). Closest candidates:`);
  for (const s of r.scoreboard.slice(0, 3))
    err(`  - ${s.path} (score ${s.score})`);
  if (!r.scoreboard.length) err("  (nothing scored at all)");
}

export function renderSlice(r: RecallResult, trace = false): void {
  if (trace) return renderTrace(r);
  const s = r.slice!;
  const via = r.via ? ` (via pointer from ${r.via.from})` : "";
  out(`${s.path}:${s.startLine}-${s.endLine}${s.heading ? `  ## ${s.heading}` : ""}${via}`);
  out("");
  out(s.text);
  out("");
}

// The full 8-step dump (--trace), mirroring the Playground cards (PRD-06 §4).
export function renderTrace(r: RecallResult): void {
  out(`1 you        ${r.question}`);
  out(`2 words()    kept: [${r.keywords.join(", ")}]`);
  out(`3 scoreboard (not one file has been opened yet)`);
  for (const s of r.scoreboard) {
    const g = s.signals;
    out(`   ${s.score.toString().padStart(4)}  ${s.path}  ` +
        `(cat ${g.catalogue} · name ${g.name} · topic ${g.topic} · prefix ${g.prefix} · heading ${g.heading} · distinct ${s.distinct})`);
  }
  out(`4 open       ${r.scoreboard[0]?.path ?? "(nothing)"} — every other candidate stays shut`);
  if (r.slice) {
    const s = r.slice;
    out(`5 slice      ${s.path} lines ${s.startLine}-${s.endLine}` +
        (s.heading ? ` (heading: ${s.heading})` : " (densest line -10/+16)"));
  }
  if (r.via)
    out(`6 pointer    ${r.via.from} -> ${r.via.link} -> ${r.via.to}` +
        (r.via.heading ? ` #${r.via.heading}` : "") + "  (one hop, never more)");
  else
    out(`6 pointer    (no hop)`);
  if (r.prompt) {
    out(`7 prompt     ${Buffer.byteLength(r.prompt, "utf8")} bytes packed:`);
    out(r.prompt.split("\n").map(l => `   | ${l}`).join("\n"));
  }
  out(`8 model      belongs to the caller: ${receipt(r.bill)}`);
}
