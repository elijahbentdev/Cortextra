import { test, expect } from "@playwright/test";

test("graph loads, layouts switch, search dims and flies (A-05.4)", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveTitle("Cortextra");
  await page.waitForFunction(() => (window as any).__cortextraPerf?.nodes > 0);

  for (const layout of ["Rings", "Circle", "Hex", "Force"]) {
    await page.getByRole("button", { name: layout, exact: true }).click();
    await page.waitForTimeout(400);
    const perf = await page.evaluate(() => (window as any).__cortextraPerf);
    expect(perf.nodes).toBeGreaterThan(0);
  }

  await page.keyboard.press("/");
  await page.locator('input[type="search"]').fill("tools");
  await expect(page.getByText(/hits — Enter cycles/)).toBeVisible();
  await page.keyboard.press("Escape");
});

test("panel: playground trace matches the engine (A-06.2 shape)", async ({ page }) => {
  await page.goto("/#/panel/playground");
  await page.locator('input[type="text"]').fill("which tts voice do we use");
  await page.getByRole("button", { name: "Trace" }).click();
  await expect(page.getByText("not one file has been opened yet")).toBeVisible();
  await expect(page.getByText("Voice: William (AU English)").first()).toBeVisible();
  const api = await page.request.post("/api/recall",
    { data: { question: "which tts voice do we use" } });
  const r = await api.json();
  expect(r.scoreboard[0].path).toBe("Tools.md");
});

test("memories lifecycle from the UI (A-06.1)", async ({ page }) => {
  await page.goto("/#/panel/memories");
  await page.getByRole("button", { name: "New memory" }).click();
  await page.locator("textarea").fill("The e2e suite wrote this memory.");
  await page.locator('input[placeholder="tts, voice"]').fill("e2e");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("The e2e suite wrote this memory.").first()).toBeVisible();

  // delete to trash, then restore from the trash tab
  await page.getByText("The e2e suite wrote this memory.").first().click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await page.getByRole("button", { name: /Trash \(/ }).click();
  await expect(page.getByRole("button", { name: "Restore" }).first()).toBeVisible();
  await page.getByRole("button", { name: "Restore" }).first().click();
  await page.getByRole("button", { name: /Memories \(/ }).click();
  await expect(page.getByText("The e2e suite wrote this memory.").first()).toBeVisible();
});

test("PWA manifest and service worker are served (A-05.9 basis)", async ({ page }) => {
  const manifest = await page.request.get("/manifest.webmanifest");
  expect(manifest.ok()).toBeTruthy();
  expect((await manifest.json()).display).toBe("standalone");
  const sw = await page.request.get("/sw.js");
  expect(sw.ok()).toBeTruthy();
});
