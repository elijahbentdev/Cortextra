import { test, expect, describe } from "bun:test";
import { join } from "node:path";
import { readFileSync, writeFileSync } from "node:fs";
import { Vault } from "../vault/vault";
import { initBrain } from "../vault/init";
import { recall } from "../engine/recall";
import { buildGraph } from "../vault/graph";
import { emptyTempVault } from "./helpers";
import { writeFileAtomic } from "../memory/atomic";

// Cortextra on plain folders: indexing.extensions adds .txt/.mdx/... as first-class
// notes (scored, sliceable, graphed). Default stays markdown-only.
async function vaultWithTxt(extensions?: string[]) {
  const { vaultPath, home } = emptyTempVault();
  await writeFileAtomic(join(vaultPath, "wifi-password.txt"),
    "The wifi password is hunter2 on the guest network.\n");
  await writeFileAtomic(join(vaultPath, "Filler.md"), "# Filler\n\nNothing relevant.\n");
  await initBrain(vaultPath, { name: "ExtTest" });
  if (extensions) {
    const cfgPath = join(vaultPath, "_brain/config.json");
    const cfg = JSON.parse(readFileSync(cfgPath, "utf8"));
    cfg.indexing = { extensions };
    writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  }
  return Vault.open(vaultPath, { home });
}

describe("indexing.extensions (plain folders)", () => {
  test("txt files are recallable notes when opted in", async () => {
    const v = await vaultWithTxt(["md", "txt"]);
    const r = await recall(v, "what is the wifi password");
    expect(r.error).toBeUndefined();
    expect(r.chosen?.path).toBe("wifi-password.txt");
    expect(r.prompt).toContain("hunter2");
    const g = buildGraph(v);
    expect(g.tail.paths).toContain("wifi-password.txt");  // a note node, not a satellite
    v.close();
  });

  test("default config stays markdown-only", async () => {
    const v = await vaultWithTxt();
    const r = await recall(v, "what is the wifi password");
    expect(r.chosen?.path).not.toBe("wifi-password.txt");
    expect(buildGraph(v).tail.paths).not.toContain("wifi-password.txt");
    v.close();
  });
});
