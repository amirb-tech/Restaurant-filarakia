import { expect, test, type Page } from "@playwright/test";
import { db } from "../../src/lib/db";
import { saveIntegration } from "../../src/lib/integrations/store";
import { shot, signUp, watch } from "./util";
test.describe.configure({ mode: "serial" });
let page: Page, email: string, errors: string[];
test.beforeAll(async ({ browser }) => { page = await browser.newPage(); errors = watch(page); });
test.afterAll(async () => { await page.close(); });
test.afterEach(() => { expect(errors.splice(0)).toEqual([]); });

test("signs up, creates an organization and shows honest numbers", async () => {
  email = await signUp(page, "Harbor Studio");
  await expect(page.getByRole("link", { name: /^Agents 18/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /^Completed 0/ })).toBeVisible();
  await expect(page.getByText("The background worker is not running")).toHaveCount(0);
  await shot(page, "home-empty");
});
test("creates a department and an agent with the wizard", async () => {
  await page.goto("/departments"); await page.getByRole("button", { name: "New department" }).click(); await page.getByLabel("Name").fill("Finance"); await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("heading", { name: "Finance" })).toBeVisible(); await shot(page, "departments");
  await page.goto("/agents/new"); await page.getByLabel("Name", { exact: true }).fill("Nora"); await page.getByLabel("Job title").fill("Finance Analyst"); await page.getByLabel("Department").selectOption({ label: "Finance" }); await page.getByLabel("Reports to").selectOption({ label: "Olivia, Chief Operating Officer" });
  await page.locator('input[type="file"]').setInputFiles({ name: "a.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64") });
  await expect(page.getByRole("button", { name: "Remove", exact: true })).toBeVisible();
  await expect(page.getByRole("radio", { name: /./ })).toHaveCount(30); await page.getByRole("radio", { name: /Red hair in a bun/ }).check({ force: true }); await expect(page.locator('img[src="/avatars/04.webp"]')).toHaveCount(2); await shot(page, "wizard-1");
  const next = page.getByRole("button", { name: "Continue" }); await next.click(); await page.getByLabel("Personality").fill("Careful and direct"); await next.click();
  await page.getByLabel("Add a responsibility").fill("Track spending"); await page.getByLabel("Add a responsibility").press("Enter"); await next.click();
  await page.getByRole("radio", { name: /2\. Operator/ }).check(); await page.getByLabel("Post to Slack permission").selectOption("approval"); await page.getByLabel("Record decision permission").selectOption("auto"); await shot(page, "wizard-tools"); await next.click(); await shot(page, "wizard-model"); await next.click();
  await page.getByRole("button", { name: "Create agent" }).click(); await expect(page.getByRole("heading", { name: "Nora" })).toBeVisible(); await expect(page.getByText("Finance Analyst")).toBeVisible(); await expect(page.getByRole("main").locator('img[src="/avatars/04.webp"]').first()).toBeVisible();
});
test("edits, pauses, resumes, duplicates and deletes an agent", async () => {
  await page.getByRole("link", { name: "Edit" }).click(); await page.getByLabel("Job title").fill("Senior Finance Analyst"); await page.getByRole("button", { name: "Save agent" }).click(); await expect(page.getByText("Senior Finance Analyst")).toBeVisible();
  await page.getByRole("main").getByRole("button", { name: "Pause" }).click(); await expect(page.getByRole("button", { name: "Resume" })).toBeVisible(); await page.getByRole("button", { name: "Resume" }).click(); await expect(page.getByRole("main").getByRole("button", { name: "Pause" })).toBeVisible();
  await page.getByRole("button", { name: "More actions for Nora" }).click(); await page.getByRole("menuitem", { name: "Duplicate" }).click(); await expect(page.getByRole("heading", { name: "Nora (copy)" })).toBeVisible();
  await page.getByRole("button", { name: "More actions for Nora (copy)" }).click(); await page.getByRole("menuitem", { name: "Delete" }).click(); await page.getByRole("button", { name: "Delete agent" }).click(); await page.waitForURL("**/agents"); await expect(page.getByText("Nora", { exact: true })).toBeVisible(); await expect(page.getByText("Nora (copy)", { exact: true })).toHaveCount(0); await shot(page, "agents");
});
test("changes the hierarchy by dragging in the chart", async () => {
  await page.goto("/organization"); const nora = page.locator(".react-flow__node", { hasText: "Nora" }), maya = page.locator(".react-flow__node", { hasText: "Marketing Director" }); await expect(nora).toBeVisible(); await page.waitForTimeout(500); await shot(page, "organization");
  const a = (await nora.boundingBox())!, b = (await maya.boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height * 0.3); await page.mouse.down(); await page.mouse.move(a.x + 40, a.y + 40, { steps: 4 }); await page.mouse.move(b.x + b.width / 2, b.y + b.height * 0.4, { steps: 12 }); await page.mouse.up();
  await expect(page.getByText("Reporting line changed")).toBeVisible(); await page.reload(); await page.locator(".react-flow__node", { hasText: "Nora" }).click(); await page.waitForURL("**/agents/**"); await expect(page.getByRole("link", { name: "Maya" })).toBeVisible();
  await page.goto("/organization"); await page.getByRole("button", { name: "Collapse departments" }).click(); await expect(page.locator(".react-flow__node", { hasText: "Maya" })).toHaveCount(0); await page.getByRole("button", { name: "Expand all" }).click(); await expect(page.locator(".react-flow__node", { hasText: "Maya" })).toBeVisible();
});
test("runs a real task, and the result can be reviewed", async () => {
  await page.goto("/tasks"); await page.getByRole("button", { name: "New task" }).click(); const d = page.getByRole("dialog"); await d.getByLabel("Title").fill("Summarize our spending rules"); await d.getByLabel("Assign to").selectOption({ label: "Nora, Senior Finance Analyst" }); await d.getByRole("switch").click(); await shot(page, "task-form"); await d.getByRole("button", { name: "Create task" }).click();
  await page.waitForURL(/tasks\/[0-9a-f-]{36}/); await expect(page.getByText("Review result")).toBeVisible({ timeout: 12_000 }); await shot(page, "task-review"); await page.getByRole("button", { name: "Accept" }).click();
  await expect(page.locator("header").getByText("Completed")).toBeVisible(); await expect(page.getByText("[Simulated reply]").first()).toBeVisible(); await page.getByLabel("Note").fill("Used in the March plan"); await page.getByRole("button", { name: "Add note" }).click(); await expect(page.locator("li", { hasText: "Used in the March plan" })).toBeVisible(); await shot(page, "task-done");
});
test("assigns an unowned task from its page", async () => {
  await page.goto("/tasks"); await page.getByRole("main").getByRole("link", { name: /Write our onboarding checklist/ }).first().click(); await page.waitForURL(/tasks\/[0-9a-f-]{36}/); await expect(page.getByText("Unassigned")).toBeVisible();
  await page.getByRole("button", { name: "Assign", exact: true }).click(); const d = page.getByRole("dialog"); await expect(d.getByLabel("Assign to")).toHaveValue("brain"); await shot(page, "task-assign"); await d.getByRole("button", { name: "Assign", exact: true }).click();
  await expect(d).toHaveCount(0); await expect(page.getByText("Review result")).toBeVisible({ timeout: 30_000 }); await expect(page.getByText("Unassigned")).toHaveCount(0); await expect(page.getByText(/Assigned "Write our onboarding checklist" to The Brain/).first()).toBeVisible();
  await page.getByRole("button", { name: "Accept" }).click(); await expect(page.locator("header").getByText("Completed")).toBeVisible();
});
test("The Brain delegates from a conversation and reports back", async () => {
  await page.goto("/brain"); const box = page.getByLabel(/^Message /).first(); await box.fill("Ask marketing to research three new opportunities."); await box.press("Enter");
  await expect(page.getByText(/finished/).first()).toBeVisible({ timeout: 40_000 }); await expect(page.getByRole("main").getByText("Rhea").first()).toBeVisible(); await shot(page, "brain");
  await page.goto("/tasks?status=completed"); await expect(page.getByRole("main").getByRole("link", { name: /Rhea/ })).toBeVisible();
});
test("keeps a message typed before the page is interactive", async () => {
  const slow = "**/_next/static/**/*.js*"; await page.route(slow, async (r) => { await new Promise((ok) => setTimeout(ok, 1500)); await r.continue().catch(() => {}); });
  await page.goto("/brain", { waitUntil: "commit" }); const box = page.locator("textarea[aria-label^=Message]").first(); await box.click(); await page.keyboard.type("Hello there"); await expect(page.getByRole("button", { name: "Send" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Send" })).toBeEnabled(); await expect(box).toHaveValue("Hello there"); await page.unroute(slow);
});
test("asks before a sensitive action and never acts alone", async () => {
  await page.goto("/brain"); const box = page.getByLabel(/^Message /).first(); await box.fill("Pause everyone please"); await box.press("Enter"); await expect(page.getByRole("button", { name: "Reject" })).toBeVisible();
  await expect(page.getByText("All agents are paused")).toHaveCount(0); await shot(page, "brain-approval"); await page.getByRole("button", { name: "Reject" }).click(); await expect(page.getByRole("button", { name: "Reject" })).toHaveCount(0);
  await page.goto("/approvals"); await expect(page.getByText("rejected", { exact: false }).first()).toBeVisible(); await shot(page, "approvals");
});
test("stores, finds, edits and deletes memory", async () => {
  await page.goto("/brain"); await page.getByRole("button", { name: "Add memory" }).click(); const d = page.getByRole("dialog"); await d.getByLabel("Title").fill("Zebra pricing rule"); await d.getByLabel("Content").fill("Never discount more than ten percent."); await d.getByRole("button", { name: "Save" }).click(); await expect(page.getByText("Zebra pricing rule")).toBeVisible();
  await page.getByLabel("Search all memory").fill("discount more"); await expect(page.getByText("How we write")).toHaveCount(0); await expect(page.getByText("Zebra pricing rule")).toBeVisible();
  await page.getByRole("button", { name: "Edit Zebra pricing rule" }).click(); await d.getByLabel("Title").fill("Zebra rule two"); await d.getByRole("button", { name: "Save" }).click(); await page.getByRole("button", { name: "Delete Zebra rule two" }).click(); await d.getByRole("button", { name: "Delete" }).click(); await expect(page.getByText("Zebra rule two", { exact: true })).toHaveCount(0);
});
test("prepares a brief from recorded data", async () => {
  await page.goto("/brief"); await page.getByRole("button", { name: "Prepare a brief now" }).first().click(); await expect(page.getByText("Simulated brief from the offline test model.").first()).toBeVisible({ timeout: 30_000 }); await expect(page.getByRole("link", { name: /Summarize our spending rules/ })).toBeVisible(); await expect(page.getByText("No business data is connected.")).toBeVisible(); await shot(page, "brief");
  await page.getByRole("button", { name: "Schedule" }).click(); const d = page.getByRole("dialog"); await d.getByLabel("Time", { exact: true }).fill("06:45"); await d.getByRole("button", { name: "Save schedule" }).click(); await expect(page.getByText(/Prepared at 06:45/)).toBeVisible();
});
test("shows health and performance from what really ran", async () => {
  await page.goto("/health"); await page.getByRole("button", { name: "Check now" }).click(); await expect(page.getByText("Checks finished")).toBeVisible(); await expect(page.getByText("Healthy").first()).toBeVisible(); await shot(page, "health");
  await page.goto("/performance"); await expect(page.getByRole("cell", { name: "Nora" })).toBeVisible(); await page.getByRole("button", { name: "Show table" }).first().click(); await expect(page.getByRole("columnheader", { name: "Day" })).toBeVisible(); await page.getByRole("button", { name: "Show chart" }).click(); await shot(page, "performance");
  await page.getByRole("button", { name: "7 days" }).click(); await page.waitForURL(/from=/); await expect(page.getByRole("cell", { name: "Nora" })).toBeVisible();
});
test("does not claim integrations it does not have, and accepts business data", async ({ request }) => {
  await page.goto("/integrations"); await expect(page.locator("section", { hasText: "Slack" }).first().getByText("Not connected")).toBeVisible(); await shot(page, "integrations");
  await page.getByRole("button", { name: "Create token" }).click(); const token = (await page.getByRole("dialog").locator("pre").first().innerText()).trim();
  const r = await request.post("/api/ingest", { headers: { Authorization: `Bearer ${token}` }, data: { source: "e2e", metric: "revenue", value: 1250.5, unit: "EUR", date: new Date().toISOString().slice(0, 10) } }); expect(r.status()).toBe(200);
  expect((await request.post("/api/ingest", { headers: { Authorization: `Bearer ${token}x` }, data: {} })).status()).toBe(401);
  await page.goto("/performance"); await expect(page.getByText("revenue, EUR").first()).toBeVisible();
});
test("connects Composio, signs in to Outlook, and links Telegram", async () => {
  await page.goto("/integrations"); const d = page.getByRole("dialog"), card = (n: string) => page.locator("section", { hasText: n }).first();
  await card("Composio: Outlook").getByRole("button", { name: "Connect" }).click(); await d.getByLabel("API key").fill("nope"); await d.getByRole("button", { name: "Test and save" }).click(); await expect(page.getByText(/Invalid API key/).first()).toBeVisible();
  await d.getByLabel("API key").fill("ak_good"); await d.getByRole("button", { name: "Test and save" }).click(); await expect(card("Composio: Outlook").getByText("No apps signed in yet.")).toBeVisible();
  await page.getByRole("button", { name: "Sign in to Outlook or another app" }).click(); await d.getByLabel("Find an app").fill("trello"); await d.getByRole("button", { name: "Search" }).click(); await expect(d.getByText("Needs a setup step")).toBeVisible();
  await d.getByLabel("Find an app").fill(""); await shot(page, "composio-apps");
  await page.route("https://connect.composio.dev/**", (r) => r.fulfill({ status: 302, headers: { location: new URL(r.request().url()).searchParams.get("back")! + "&status=success" } }));
  await d.getByRole("button", { name: "Sign in to Outlook" }).click(); await page.waitForURL(/app=outlook/); await expect(page.getByText("Signed in to Outlook.")).toBeVisible();
  await card("Vercel").getByRole("button", { name: "Connect" }).click(); await d.getByLabel("Access token").fill("vercel-good"); await d.getByRole("button", { name: "Test and save" }).click(); await expect(card("Vercel").getByText("2 projects")).toBeVisible();
  await card("Lovable").getByRole("button", { name: "Connect" }).click(); await d.getByLabel("API key").fill("lov_x"); await d.getByRole("button", { name: "Test and save" }).click(); await expect(page.getByText(/Not saved.*Lovable/).first()).toBeVisible(); await page.keyboard.press("Escape");
  // Telegram needs a public https address, so here it is refused with the reason, then set up directly.
  await card("Telegram").getByRole("button", { name: "Connect" }).click(); await d.getByLabel("Bot token").fill("123456789:AAaaBBbbCCccDDddEEeeFFff"); await d.getByRole("button", { name: "Test and save" }).click(); await expect(page.getByText(/public https/).first()).toBeVisible(); await page.keyboard.press("Escape");
  const [o] = await db()`select m.organization_id as id from organization_members m join users u on u.id = m.user_id where u.email = ${email}`;
  await saveIntegration(o.id, "telegram", { status: "connected", account_label: "@kingsley_test_bot", secrets: { bot_token: "1:x", webhook_secret: "y" }, config: { bot_username: "kingsley_test_bot" } });
  await page.reload(); await page.getByRole("button", { name: "Link my Telegram" }).click(); await expect(page.getByRole("link", { name: "Open Telegram" })).toHaveAttribute("href", /^https:\/\/t\.me\/kingsley_test_bot\?start=[\w-]{32}$/); await shot(page, "connectors");
});
test("connects Grok only with a working key, and an agent answers with it", async () => {
  await page.goto("/integrations"); const card = page.locator("section", { hasText: "Grok (xAI)" }).first(), d = page.getByRole("dialog");
  await card.getByRole("button", { name: "Connect" }).click(); await d.getByLabel("API key").fill("wrong-key"); await d.getByRole("button", { name: "Test and save" }).click();
  await expect(page.getByText("xAI rejected the API key").first()).toBeVisible(); await shot(page, "grok-rejected");
  await d.getByLabel("API key").fill("xai-e2e-4321"); await d.getByRole("button", { name: "Test and save" }).click(); await expect(card.getByText("Key ending 4321")).toBeVisible(); await shot(page, "grok-connected");
  await page.goto("/agents"); await page.getByText("Nora", { exact: true }).click(); await page.getByRole("link", { name: "Edit" }).click(); await page.getByRole("button", { name: /Model and memory/ }).click();
  await page.getByLabel("Provider").selectOption({ label: "xAI (Grok)" }); await expect(page.getByRole("combobox", { name: /^Model/ })).toHaveValue("grok-4.7"); await shot(page, "grok-agent");
  await page.getByRole("button", { name: "Save agent" }).click(); await expect(page.getByRole("heading", { name: "Nora" })).toBeVisible();
  await page.goto("/"); await page.getByRole("button", { name: "New task" }).click(); await d.getByLabel("Title").fill("Try Grok"); await d.getByLabel("Assign to").selectOption({ label: "Nora, Senior Finance Analyst" }); await d.getByRole("button", { name: "Create task" }).click(); await page.waitForURL(/tasks\/[0-9a-f-]{36}/);
  await expect(page.locator("header").getByText("Completed", { exact: true })).toBeVisible({ timeout: 25_000 }); await page.goto("/health"); await page.getByRole("button", { name: "Check now" }).click(); await expect(page.getByText("Checks finished")).toBeVisible(); await expect(page.getByText("xAI (Grok)").first()).toBeVisible();
});
test("creates a recurring task and changes the policy", async () => {
  await page.goto("/tasks"); await page.getByRole("button", { name: "Add schedule" }).click(); const d = page.getByRole("dialog"); await d.getByLabel("Title").fill("Weekly report"); await d.getByLabel("Repeat").selectOption({ label: "Every Monday" }); await d.getByRole("button", { name: "Add schedule" }).click(); await expect(page.getByText(/Every Monday at 09:00/)).toBeVisible(); await shot(page, "tasks");
  await page.goto("/settings"); await page.getByLabel("Tasks running at once").fill("6"); await page.getByRole("button", { name: "Save policy" }).click(); await expect(page.getByText("Policy saved")).toBeVisible(); await page.reload(); await expect(page.getByLabel("Tasks running at once")).toHaveValue("6");
  await page.getByLabel("Email to invite").fill(`colleague-${Date.now()}@example.com`); await page.getByRole("button", { name: "Invite" }).click(); await expect(page.getByText(/has not joined yet/)).toBeVisible(); await shot(page, "settings");
});
test("pauses everything, holds work, and resumes", async () => {
  await page.goto("/"); await page.getByRole("button", { name: "Pause all agents" }).click(); await page.getByLabel("Reason (optional)").fill("Drill"); await page.getByRole("dialog").getByRole("button", { name: "Pause all agents" }).click(); await expect(page.getByText("All agents are paused: Drill")).toBeVisible(); await expect(page.getByRole("link", { name: /^Active 0/ })).toBeVisible();
  await page.getByRole("button", { name: "New task" }).click(); const d = page.getByRole("dialog"); await d.getByLabel("Title").fill("Held while paused"); await d.getByLabel("Assign to").selectOption({ label: "Nora, Senior Finance Analyst" }); await d.getByRole("button", { name: "Create task" }).click(); await page.waitForURL(/tasks\/[0-9a-f-]{36}/); await page.waitForTimeout(3000); await expect(page.locator("header").getByText("Assigned", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Resume agents" }).click(); await expect(page.locator("header").getByText("Completed", { exact: true })).toBeVisible({ timeout: 25_000 });
});
test("folds the sidebar to symbols and keeps what needs attention one press away", async () => {
  await page.goto("/"); const nav = page.getByRole("navigation", { name: "Main" }), side = page.locator("aside"); await page.getByRole("button", { name: "Collapse sidebar" }).click(); await expect.poll(async () => (await side.boundingBox())!.width).toBe(56);
  await page.reload(); expect((await side.boundingBox())!.width).toBe(56); await shot(page, "home-slim"); await nav.getByRole("link", { name: "Tasks" }).click(); await expect(page.getByRole("heading", { name: "Tasks", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Expand sidebar" }).click(); await expect.poll(async () => (await side.boundingBox())!.width).toBe(240); await page.goto("/");
  await expect(page.getByRole("heading", { name: "Live activity" })).toHaveCount(0); await expect(page.getByText("Help small restaurants get found.")).toHaveCount(0);
  await page.getByRole("button", { name: /^Needs attention/ }).click(); await expect(page.getByRole("dialog", { name: "Needs attention" })).toBeVisible(); await shot(page, "attention"); await page.keyboard.press("Escape");
  await expect(page.getByRole("link", { name: /^Olivia, .*: Idle/ })).toBeAttached(); await page.getByRole("button", { name: "Stop animation" }).click(); await page.reload(); await page.getByRole("button", { name: "Play animation" }).click(); await expect(page.getByRole("button", { name: "Stop animation" })).toBeVisible();
});
test("keeps everything after signing out and in", async () => {
  await page.goto("/"); await expect(page.getByRole("heading", { name: "Command Center" })).toBeVisible(); await shot(page, "home"); await page.getByRole("button", { name: "Sign out" }).click(); await page.waitForURL("**/login"); await page.goto("/agents"); await page.waitForURL(/login/); await page.getByLabel("Email").fill(email); await page.getByLabel("Password").fill("correct-horse-9"); await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("link", { name: "Nora" }).first()).toBeVisible();
});
