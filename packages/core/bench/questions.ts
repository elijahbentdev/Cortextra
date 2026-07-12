import { parse as parseYaml } from "yaml";
import { writeFileAtomic } from "../memory/atomic";
import type { Vault } from "../vault/vault";
import type { QuestionSet } from "./run";

export const DEFAULT_PASS_BAR = { tokensSavedPct: 40, timeSavedPct: 40, requireAllCorrect: true };

// R-07.3: cortextra bench init seeds 8 templated questions the user edits.
export const TEMPLATE_QUESTIONS = `version: 1
passBar: { tokensSavedPct: 40, timeSavedPct: 40, requireAllCorrect: true }
questions:
  - id: T1
    q: "which tts voice do we use"
    expect: ["William"]
  - id: T2
    q: "what are the 3 phases of the content pipeline framework"
    expect: ["phase"]
    verify: manual
  - id: T3
    q: "REPLACE: a fact that lives in one pinned note"
    expect: ["REPLACE"]
  - id: T4
    q: "REPLACE: a fact you saved with cortextra remember"
    expect: ["REPLACE"]
  - id: T5
    q: "REPLACE: a fact behind a pointer note"
    expect: ["REPLACE"]
  - id: T6
    q: "REPLACE: a fact in a deep subfolder"
    expect: ["REPLACE"]
  - id: T7
    q: "REPLACE: a config or setting you look up often"
    expect: ["REPLACE"]
  - id: T8
    q: "REPLACE: a hard multi-word lookup"
    expect: ["REPLACE"]
    verify: manual
`;

export async function loadQuestions(v: Vault, file?: string): Promise<QuestionSet> {
  const raw = file
    ? await Bun.file(file).text()
    : await v.readBrainFile("bench/questions.yaml");
  if (!raw) throw new Error("no questions file; run: cortextra bench init");
  const y = parseYaml(raw) as QuestionSet;
  if (!y?.questions?.length) throw new Error("questions.yaml has no questions");
  return { version: y.version ?? 1, passBar: { ...DEFAULT_PASS_BAR, ...y.passBar },
           questions: y.questions.map(q => ({ ...q, expect: q.expect ?? [] })) };
}

export async function initQuestions(v: Vault): Promise<string> {
  const path = v.abs("_brain/bench/questions.yaml");
  if (!(await v.noteExists("_brain/bench/questions.yaml")))
    await writeFileAtomic(path, TEMPLATE_QUESTIONS);
  return path;
}
