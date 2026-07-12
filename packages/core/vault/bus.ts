import type { Bus } from "./types";

// Tiny synchronous event fan-out. Core emits; the server bridges to WebSocket.
export class EventBus implements Bus {
  private handlers = new Map<string, Set<(payload: unknown) => void>>();
  private anyHandlers = new Set<(type: string, payload: unknown) => void>();

  emit(type: string, payload: unknown): void {
    for (const fn of this.handlers.get(type) ?? []) { try { fn(payload); } catch { /* listener error never breaks core */ } }
    for (const fn of this.anyHandlers) { try { fn(type, payload); } catch { /* ditto */ } }
  }
  on(type: string, fn: (payload: unknown) => void): () => void {
    let set = this.handlers.get(type);
    if (!set) this.handlers.set(type, (set = new Set()));
    set.add(fn);
    return () => set!.delete(fn);
  }
  onAny(fn: (type: string, payload: unknown) => void): () => void {
    this.anyHandlers.add(fn);
    return () => this.anyHandlers.delete(fn);
  }
}
