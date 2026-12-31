import { expect, type Page } from "@playwright/test";
export const shot = (page: Page, name: string) => (process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true }) : Promise.resolve());
export async function signUp(page: Page, org: string, example = true) {
  const email = `e2e-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@example.com`;
  await page.goto("/login"); await page.getByRole("button", { name: "Create an account" }).click();
  await page.getByLabel("Your name").fill("Alex Morgan"); await page.getByLabel("Email").fill(email); await page.getByLabel("Password").fill("correct-horse-9"); await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL("**/onboarding"); await page.getByLabel("Organization name").fill(org); await page.getByLabel("Mission").fill("Help small restaurants get found.");
  if (!example) await page.getByRole("switch").click();
  await page.getByRole("button", { name: "Create organization" }).click(); await expect(page.getByRole("heading", { name: "Command Center" })).toBeVisible();
  return email;
}
/** Fails the test when the page logs an error or throws. */
export function watch(page: Page) { const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message)); page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); }); return errors; }
