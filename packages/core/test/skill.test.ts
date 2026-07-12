import { test, expect, describe } from "bun:test";
import { join } from "node:path";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { SKILL_MD } from "../vault/claudemd";
import { installSkill } from "../vault/init";
import { emptyTempVault } from "./helpers";

describe("cortextra-brain skill", () => {
  test("repo copy and installer constant are identical", () => {
    const repoCopy = readFileSync(
      fileURLToPath(new URL("../../../skills/cortextra-brain/SKILL.md", import.meta.url)), "utf8");
    expect(repoCopy.replace(/\r\n/g, "\n")).toBe(SKILL_MD);
  });

  test("installSkill writes the skill once and is idempotent", async () => {
    const { vaultPath } = emptyTempVault();
    expect(await installSkill(vaultPath)).toBe(true);
    const p = join(vaultPath, ".claude", "skills", "cortextra-brain", "SKILL.md");
    expect(existsSync(p)).toBe(true);
    expect(readFileSync(p, "utf8")).toContain("brain_recall");
    expect(await installSkill(vaultPath)).toBe(false);       // already current
  });
});
