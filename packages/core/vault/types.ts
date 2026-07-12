import type { Catalogue } from "../memory/catalogue";
import type { VaultConfig } from "./config";
import type { VaultIndex } from "../engine/score";

// The in-memory index the whole system shares: PRD-01 scoring surface plus the
// no-rescan patch operations PRD-02 R-02.7 requires.
export interface CortextraIndex extends VaultIndex {
  applyMemoryAdded(id: string, notePath: string, keywords: string[]): void;
  applyMemoryRemoved(id: string, notePath: string): void;
}

export interface Bus {
  emit(type: string, payload: unknown): void;
  on(type: string, fn: (payload: unknown) => void): () => void;
}

export type TopicsFile = {
  version: number;
  topics: Record<string, string>;
  disabled?: Record<string, string>;
};
