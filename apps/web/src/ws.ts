// WS /ws with auto-reconnect; events fan out to subscribers (PRD-04 §3).
type Handler = (payload: any) => void;

const handlers = new Map<string, Set<Handler>>();
let sock: WebSocket | null = null;
let retryMs = 500;

export function wsOn(type: string, fn: Handler): () => void {
  let set = handlers.get(type);
  if (!set) handlers.set(type, (set = new Set()));
  set.add(fn);
  return () => set!.delete(fn);
}

export function wsConnect(): void {
  if (sock && (sock.readyState === WebSocket.OPEN || sock.readyState === WebSocket.CONNECTING)) return;
  const proto = location.protocol === "https:" ? "wss" : "ws";
  sock = new WebSocket(`${proto}://${location.host}/ws`);
  sock.onopen = () => { retryMs = 500; };
  sock.onmessage = (ev) => {
    try {
      const { type, payload } = JSON.parse(String(ev.data));
      for (const fn of handlers.get(type) ?? []) fn(payload);
      for (const fn of handlers.get("*") ?? []) fn({ type, payload });
    } catch { /* malformed frame */ }
  };
  sock.onclose = () => {
    sock = null;
    setTimeout(wsConnect, retryMs);
    retryMs = Math.min(retryMs * 2, 10_000);
  };
  sock.onerror = () => sock?.close();
}
