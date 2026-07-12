import { gzipSync } from "bun";
import { ServerState } from "./state";
import { route } from "./routes";
import { staticWeb } from "./static";

export { ServerState } from "./state";
export { encodeGraph, decodeGraph } from "./graphbin";

export const SERVER_VERSION = "0.1.0";

export type ServeOpts = { port: number; host?: string; token?: string };

const LOCALS = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

export function startServer(state: ServerState, opts: ServeOpts) {
  const server = Bun.serve({
    port: opts.port, hostname: opts.host ?? "127.0.0.1", idleTimeout: 120,
    async fetch(req, srv) {
      // D-10 / A-04.6: localhost never needs auth; off-localhost needs the bearer.
      const ip = srv.requestIP(req)?.address ?? "";
      if (!LOCALS.has(ip) &&
          req.headers.get("authorization") !== `Bearer ${opts.token ?? ""}`)
        return new Response("unauthorized", { status: 401 });
      const url = new URL(req.url);
      if (url.pathname === "/ws")
        return srv.upgrade(req) ? undefined : new Response("upgrade required", { status: 426 });
      let res: Response | null = null;
      if (url.pathname.startsWith("/api/")) {
        try { res = await route(state, req, url); }
        catch (e) {
          res = new Response(JSON.stringify({ error: e instanceof Error ? e.message : String(e) }),
            { status: 500, headers: { "content-type": "application/json" } });
        }
        if (!res) res = new Response(JSON.stringify({ error: "not found" }),
          { status: 404, headers: { "content-type": "application/json" } });
      } else {
        res = await staticWeb(url);
      }
      // gzip sizeable API payloads when accepted (R-04.4)
      if (url.pathname.startsWith("/api/") &&
          (req.headers.get("accept-encoding") ?? "").includes("gzip")) {
        const buf = new Uint8Array(await res.arrayBuffer());
        if (buf.byteLength > 8192) {
          const headers = new Headers(res.headers);
          headers.set("content-encoding", "gzip");
          return new Response(gzipSync(buf), { status: res.status, headers });
        }
        return new Response(buf, { status: res.status, headers: res.headers });
      }
      return res;
    },
    websocket: {
      open(ws) { state.bus.subscribe(ws); },
      close(ws) { state.bus.unsubscribe(ws); },
      message() { /* server push only */ },
    },
  });
  return server;
}

export async function serveDaemon(opts: { port: number; host?: string; token?: string;
                                          vaultRef?: string; open?: boolean }): Promise<void> {
  const state = new ServerState(SERVER_VERSION);
  await state.start(opts.vaultRef);
  const server = startServer(state, opts);
  const url = `http://${opts.host ?? "127.0.0.1"}:${opts.port}`;
  console.error(`cortextra daemon on ${url} — vault "${state.vault.cfg.name}" (${state.vault.stats().files} files)`);
  if (opts.open) {
    const opener = process.platform === "win32" ? ["cmd", "/c", "start", "", url]
      : process.platform === "darwin" ? ["open", url] : ["xdg-open", url];
    Bun.spawn(opener, { stdout: "ignore", stderr: "ignore" });
  }
  const shutdown = async () => { await state.stop(); server.stop(true); process.exit(0); };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
  await new Promise(() => undefined);            // run until signaled
}
