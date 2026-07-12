import { test, expect } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// A-07.6: the traceability table maps A-ids to test files; this test keeps the
// table honest by asserting every referenced file exists.
const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));

test("traceability table references only files that exist", () => {
  const table = readFileSync(join(repoRoot, "docs", "traceability.md"), "utf8");
  const refs = new Set<string>();
  for (const m of table.matchAll(/(packages\/[\w/.-]+\.(?:ts|tsx))/g)) refs.add(m[1]);
  expect(refs.size).toBeGreaterThan(10);
  for (const ref of refs)
    expect(existsSync(join(repoRoot, ref)), `${ref} referenced but missing`).toBe(true);
});

test("every PRD acceptance id appears in the table", () => {
  const table = readFileSync(join(repoRoot, "docs", "traceability.md"), "utf8");
  for (const id of ["A-01.1", "A-01.7", "A-02.1", "A-02.5", "A-03.4", "A-03.7",
                    "A-04.4", "A-04.7", "A-07.1", "A-07.7", "A-07.8"])
    expect(table.includes(id), `${id} missing from traceability`).toBe(true);
});
