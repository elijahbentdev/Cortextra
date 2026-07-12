import { create } from "zustand";
import { api } from "../api";
import { wsOn } from "../ws";

export type MemoryRow = { id: string; title: string; topics: string[]; keywords: string[];
                          description: string; created: string; source: string; notePath: string;
                          stale: boolean };
export type TrashRow = { id: string; name: string; deletedAt: string | null; daysUntilPurge: number };
export type Finding = { code: string; severity: "error" | "warn" | "info"; detail: string };
export type RecallResult = {
  question: string; keywords: string[]; stripped?: string[];
  scoreboard: Array<{ path: string; score: number; distinct: number;
    signals: { catalogue: number; name: number; topic: number; prefix: number; heading: number } }>;
  chosen?: { path: string };
  slice?: { path: string; startLine: number; endLine: number; heading?: string; text: string };
  via?: { from: string; link: string; to: string; heading?: string };
  prompt?: string;
  bill: { bytesRead: number; elapsedMs: number; filesOpened: number; tokensSpent: number; costUsd: number };
  error?: string;
};

type Toast = { text: string; undo?: () => Promise<void> } | null;

type PanelState = {
  trace: RecallResult | null;
  traceBusy: boolean;
  memories: MemoryRow[];
  trash: TrashRow[];
  doctor: Finding[] | null;
  health: { version?: string; vault?: { id: string; name: string; path: string };
            claudeAvailable?: boolean; watcher?: string } | null;
  toast: Toast;
  runTrace(question: string): Promise<void>;
  deleteMemory(id: string): Promise<void>;
  refresh(): Promise<void>;
  setToast(t: Toast): void;
};

export const usePanel = create<PanelState>()((set, get) => ({
  trace: null, traceBusy: false, memories: [], trash: [], doctor: null, health: null, toast: null,

  async runTrace(question) {
    set({ traceBusy: true });
    try { set({ trace: await api.post("/api/recall", { question, trace: true }) }); }
    finally { set({ traceBusy: false }); }
  },

  async deleteMemory(id) {
    await api.delete(`/api/memories/${id}`);          // to trash (R-06.1)
    set({ memories: get().memories.filter(m => m.id !== id) });
    get().setToast({
      text: `Deleted ${id}`,
      undo: async () => {
        await api.post(`/api/memories/${id}/restore`);
        await get().refresh();
      },
    });
    void get().refresh();
  },

  async refresh() {
    const [memories, trash, doctor, health] = await Promise.all([
      api.get<MemoryRow[]>("/api/memories"),
      api.get<TrashRow[]>("/api/memories/trash"),
      api.get<Finding[]>("/api/doctor"),
      api.get("/api/health"),
    ]);
    set({ memories, trash, doctor, health });
  },

  setToast(t) {
    set({ toast: t });
    if (t) setTimeout(() => { if (get().toast === t) set({ toast: null }); }, 10_000);
  },
}));

// WS wiring at app boot: deltas and doctor reports refresh the panel (PRD-06 13.1)
let wired = false;
export function wirePanelWs(): void {
  if (wired) return;
  wired = true;
  const refresh = () => void usePanel.getState().refresh().catch(() => undefined);
  wsOn("graph:delta", refresh);
  wsOn("doctor:report", refresh);
  wsOn("vault:switched", refresh);
}
