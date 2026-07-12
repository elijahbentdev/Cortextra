import type { ScoreRow } from "./score";

export type Bill = {
  bytesRead: number; elapsedMs: number; filesOpened: number;
  tokensSpent: 0; costUsd: 0;
};

export type RecallError = "E_NO_KEYWORDS" | "E_LOW_CONFIDENCE" | "E_FILE_VANISHED";

export type RecallResult = {
  question: string;
  keywords: string[];
  scoreboard: ScoreRow[];                 // top 10, per-signal breakdown (R-01.11)
  chosen?: { path: string };
  slice?: { path: string; startLine: number; endLine: number; heading?: string; text: string };
  via?: { from: string; link: string; to: string; heading?: string };
  prompt?: string;                        // buildAsk output
  bill: Bill;
  error?: RecallError;
  stripped?: string[];                    // E_NO_KEYWORDS: the binned tokens (R-01.6)
};
