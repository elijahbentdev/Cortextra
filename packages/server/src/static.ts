import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { EMBEDDED } from "./embedded.generated";

// R-04.5: serve the built web app at / with PWA manifest and service worker.
// App shell only; API responses are never cached (the SW enforces the same).
// Order: apps/web/dist on disk (dev, repo checkouts), then the files embedded
// into the compiled binary by scripts/embed-web.ts (single-file cortextra.exe).
const CANDIDATES = [
  fileURLToPath(new URL("../../../apps/web/dist", import.meta.url)),
  join(process.cwd(), "apps/web/dist"),
];

const MIME: Record<string, string> = {
  html: "text/html; charset=utf-8", js: "text/javascript", css: "text/css",
  json: "application/json", webmanifest: "application/manifest+json",
  svg: "image/svg+xml", png: "image/png", ico: "image/x-icon", woff2: "font/woff2",
};

export function webRoot(): string | null {
  for (const c of CANDIDATES) {
    try { if (existsSync(join(c, "index.html"))) return c; } catch { /* $bunfs etc. */ }
  }
  return null;
}

const respond = (file: ReturnType<typeof Bun.file>, rel: string): Response =>
  new Response(file, { headers: {
    "content-type": MIME[rel.split(".").pop() ?? "html"] ?? "application/octet-stream",
    "cache-control": rel.endsWith("index.html") || rel.endsWith(".webmanifest") || rel.endsWith("sw.js")
      ? "no-cache" : "public, max-age=31536000, immutable",
  } });

export async function staticWeb(url: URL): Promise<Response> {
  let rel = decodeURIComponent(url.pathname);
  if (rel.includes("..")) return new Response("nope", { status: 400 });
  if (rel === "/" || rel === "") rel = "/index.html";

  const root = webRoot();
  if (root) {
    let file = Bun.file(join(root, rel));
    if (!(await file.exists())) { rel = "/index.html"; file = Bun.file(join(root, rel)); } // SPA fallback
    return respond(file, rel);
  }
  const embedded = EMBEDDED[rel] ?? (EMBEDDED["/index.html"] && (rel = "/index.html", EMBEDDED["/index.html"]));
  if (embedded) return respond(Bun.file(embedded), rel);

  return new Response(
    "Cortextra daemon is running, but the web app is not built.\n" +
    "Run: bun run build:web  (then reload)\n\nAPI is live under /api/*.",
    { status: 200, headers: { "content-type": "text/plain" } });
}
