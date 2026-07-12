// The receipt line, exact house format (R-04.1). Isomorphic: imported by the
// CLI and the web playground so the two can never drift (PRD-06 13.2).
export type Bill = { bytesRead: number; elapsedMs: number; filesOpened: number;
                     tokensSpent: number; costUsd: number };

export const receipt = (b: Bill): string =>
  `bill: ${(b.bytesRead / 1024).toFixed(1)}KB read · ${b.elapsedMs.toFixed(1)}ms · ` +
  `${b.tokensSpent} tokens · $${b.costUsd.toFixed(2)}`;
