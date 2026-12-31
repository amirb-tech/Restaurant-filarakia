import { expect, test } from "@playwright/test";
import { shot, signUp, watch } from "./util";
test("the phone layout covers the daily jobs", async ({ page }) => {
  const errors = watch(page); await signUp(page, "Pocket Co");
  await shot(page, "m-home"); await page.getByRole("button", { name: "Open menu" }).click(); await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link")).toHaveCount(11); await page.waitForTimeout(250); await shot(page, "m-menu"); await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Health" }).click(); await expect(page.getByRole("heading", { name: "Health", exact: true })).toBeVisible();
  for (const p of ["/", "/brain", "/organization", "/agents", "/agents/new", "/tasks", "/departments", "/health", "/brief", "/performance", "/integrations", "/settings", "/approvals"]) {
    await page.goto(p); expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${p} scrolls sideways`).toBeLessThanOrEqual(0); await expect(page.getByLabel("Loading")).toHaveCount(0); if (process.env.SHOTS) await page.waitForTimeout(400); await shot(page, `m${p.replace(/\//g, "-")}`);
  }
  await page.getByRole("button", { name: /Talk to The Brain/ }).click(); const box = page.getByRole("dialog").getByLabel(/^Message /); await box.fill("Pause everyone"); await page.getByRole("button", { name: "Send" }).click(); await expect(page.getByRole("dialog").getByRole("button", { name: "Approve" })).toBeVisible(); await shot(page, "m-voice"); await page.getByRole("button", { name: "Close" }).click();
  await page.getByRole("navigation", { name: "Quick" }).getByRole("link", { name: "Approvals" }).click(); await page.getByRole("main").getByRole("button", { name: "Approve" }).click(); await expect(page.getByText(/All agents are paused:/)).toBeVisible(); await page.getByRole("button", { name: "Resume agents" }).click(); await expect(page.getByText(/All agents are paused:/)).toHaveCount(0);
  expect(errors).toEqual([]);
});
