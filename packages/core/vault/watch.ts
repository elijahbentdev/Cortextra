import chokidar from "chokidar";
import type { Vault } from "./vault";
import { makeExcluder } from "./glob";

// R-03.8 / R-03.11: debounced per-path, burst-aware, degrades to polling on
// watcher failure, never crashes.
export function watchVault(v: Vault): () => Promise<void> {
  const excluder = makeExcluder(v.cfg.exclude);
  const rel = (p: string) => v.relOf(p);
  const w = chokidar.watch(v.path, {
    ignored: (p: string, stats?: { isDirectory(): boolean }) => {
      const r = rel(p);
      if (!r) return false;
      return stats?.isDirectory?.() ? excluder.dir(r) : excluder.file(r);
    },
    ignoreInitial: true,
    awaitWriteFinish: { stabilityThreshold: 300, pollInterval: 100 },
  });
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const later = (p: string, fn: () => Promise<void>) => {
    clearTimeout(timers.get(p));
    timers.set(p, setTimeout(() => { timers.delete(p); void fn().catch(() => undefined); }, 300));
  };
  let burst = 0;
  const burstWindow = setInterval(() => {
    if (burst > 500) void v.revalidateAll().catch(() => undefined);   // bulk sync landed (R-03.11)
    burst = 0;
  }, 5000);
  let poller: ReturnType<typeof setInterval> | null = null;
  const enablePollingFallback = (ms: number) => {
    if (poller) return;
    v.watcherStatus = "polling";
    poller = setInterval(() => void v.revalidateAll().catch(() => undefined), ms);
  };

  v.watcherStatus = "watching";
  w.on("add",    p => { burst++; later(p, () => v.rescanFile(rel(p))); })
   .on("change", p => { burst++; later(p, () => v.rescanFile(rel(p))); })
   .on("unlink", p => { burst++; later(p, () => v.removeFile(rel(p))); })
   .on("error",  () => enablePollingFallback(30_000));   // degrade, never crash (R-03.8)
  return async () => {
    clearInterval(burstWindow);
    if (poller) clearInterval(poller);
    for (const t of timers.values()) clearTimeout(t);
    v.watcherStatus = "off";
    await w.close();
  };
}
