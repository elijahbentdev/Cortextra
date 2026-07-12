import { test, expect } from "bun:test";
import { fileURLToPath } from "node:url";
import pkg from "../package.json";

const ALLOWED = new Set(["chokidar", "yaml", "zod"]);   // the entire dependency budget of core

test("core dependency allowlist (R-01.1)", () => {
  for (const dep of Object.keys(pkg.dependencies ?? {}))
    expect(ALLOWED.has(dep)).toBe(true);
});

test("core has no LLM SDK or HTTP client anywhere in its sources (A-01.7)", async () => {
  const glob = new Bun.Glob("**/*.ts");
  const banned = [/@anthropic-ai\//, /["']openai/, /["']ollama/, /["']axios["']/,
                  /["']undici["']/, /node:https?\b/, /Math\.random\s*\(/];
  for await (const rel of glob.scan({ cwd: fileURLToPath(new URL("..", import.meta.url)) })) {
    if (rel.includes("node_modules") || rel.startsWith("test")) continue;
    const src = await Bun.file(new URL(`../${rel}`, import.meta.url)).text();
    for (const re of banned) expect(re.test(src), `${rel} matches ${re}`).toBe(false);
  }
});
