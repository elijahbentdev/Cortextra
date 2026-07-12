import { words, tokenize } from "./words";
import { score, type ScoreRow, type VaultIndex } from "./score";
import { sliceOf, type Heading } from "./slice";
import { detectPointer, landIn } from "./pointer";
import { buildAsk } from "./ask";
import type { EngineConfig } from "../vault/config";
import type { RecallResult, RecallError } from "./types";

export type NoteFile = { lines: string[]; headings: Heading[]; fmEnd: number; bytes: number };

// The surface PRD-03's Vault must provide to the engine. Nothing here can reach
// the network or a model (R-01.1).
export interface EngineVault {
  cfg: { engine: EngineConfig };
  index: VaultIndex;
  readNote(relPath: string): Promise<NoteFile>;
  flagStale(relPath: string): void;
  resolveWikilink: (linkText: string, fromPath: string) => string | null;
  isIndexLike: (path: string) => boolean;
}

type FailCtx = {
  question: string; keywords: string[]; board?: ScoreRow[];
  t0: number; bytesRead: number; filesOpened: number; stripped?: string[];
};

function fail(error: RecallError, ctx: FailCtx): RecallResult {
  return {
    question: ctx.question, keywords: ctx.keywords, scoreboard: ctx.board ?? [],
    error, stripped: ctx.stripped,
    bill: { bytesRead: ctx.bytesRead, elapsedMs: performance.now() - ctx.t0,
            filesOpened: ctx.filesOpened, tokensSpent: 0, costUsd: 0 },
  };
}

export async function recall(vault: EngineVault, question: string): Promise<RecallResult> {
  const t0 = performance.now();
  let bytesRead = 0, filesOpened = 0;
  const cfg = vault.cfg.engine;

  const keywords = words(question, cfg);                                    // step 2
  if (keywords.length === 0)
    return fail("E_NO_KEYWORDS", { question, keywords, t0, bytesRead, filesOpened,
                                   stripped: tokenize(question) });

  const board = score(keywords, vault.index, cfg.weights).slice(0, 10);     // step 3
  if (!board.length || board[0].score < cfg.minScore)
    return fail("E_LOW_CONFIDENCE", { question, keywords, board, t0, bytesRead, filesOpened });

  const winner = board[0];                                                  // step 4
  let file = await vault.readNote(winner.path).catch(() => null);
  if (file === null) {                                                      // E_FILE_VANISHED path
    vault.flagStale(winner.path);
    if (!board[1] || board[1].score < cfg.minScore)
      return fail("E_FILE_VANISHED", { question, keywords, board, t0, bytesRead, filesOpened });
    const retry = await vault.readNote(board[1].path).catch(() => null);    // retry once, next scorer
    if (retry === null) {
      vault.flagStale(board[1].path);
      return fail("E_FILE_VANISHED", { question, keywords, board, t0, bytesRead, filesOpened });
    }
    file = retry;
    board.shift();
  }
  bytesRead += file.bytes; filesOpened++;

  let slice = sliceOf(file.lines, file.headings, file.fmEnd, keywords, cfg.slice); // step 5
  let chosenPath = board[0].path;
  let via: RecallResult["via"];

  const ptr = detectPointer(slice.text, chosenPath, cfg.pointer,            // step 6
                            vault.resolveWikilink, vault.isIndexLike);
  if (ptr) {
    const target = await vault.readNote(ptr.target);
    bytesRead += target.bytes; filesOpened++;                               // 2, never 3 (R-01.17)
    const land = landIn(target.headings, keywords, ptr.heading);
    const start = land ? land.line : target.fmEnd + 1;
    const end = Math.min(target.lines.length, start + cfg.pointer.serveLines - 1);
    via = { from: chosenPath, link: ptr.rawLink, to: ptr.target, heading: land?.text };
    chosenPath = ptr.target;
    slice = { startLine: start, endLine: end, heading: land?.text,
              text: target.lines.slice(start - 1, end).join("\n") };
  }

  const prompt = buildAsk(question, { path: chosenPath, ...slice }, via,    // step 7
                          cfg.ask.evidenceCapBytes);
  return {
    question, keywords, scoreboard: board, chosen: { path: chosenPath },
    slice: { path: chosenPath, ...slice }, via, prompt,
    bill: { bytesRead, elapsedMs: performance.now() - t0, filesOpened,
            tokensSpent: 0, costUsd: 0 },                                   // step 8 belongs to the caller
  };
}
