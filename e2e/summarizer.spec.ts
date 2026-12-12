import { expect, test, type Page } from "@playwright/test";

const AI_TIMEOUT = 45_000;

// Error messages are checked through the app's #form-error box. getByRole("alert") is ambiguous
// because Next.js adds its own hidden role="alert" route announcer to every page.

function trackApiCalls(page: Page): string[] {
  const calls: string[] = [];
  page.on("request", (req) => {
    if (req.url().includes("/api/summarize")) calls.push(req.method());
  });
  return calls;
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
});

test("page loads with heading, URL input and Summarize button", async ({ page }) => {
  await expect(page).toHaveTitle("AI Content Summarizer");
  await expect(page.getByRole("heading", { level: 1, name: "AI Content Summarizer" })).toBeVisible();
  await expect(page.getByLabel("Page or API URL")).toBeVisible();
  await expect(page.getByRole("button", { name: "Summarize" })).toBeVisible();
});

test("client validation: invalid URL shows an error and makes no API call", async ({ page }) => {
  const calls = trackApiCalls(page);
  await page.getByLabel("Page or API URL").fill("not a url");
  await page.getByRole("button", { name: "Summarize" }).click();

  await expect(page.locator("#form-error")).toContainText("does not look like a valid URL");
  await expect(page.locator("article")).toHaveCount(0);
  expect(calls).toHaveLength(0);
});

test("HTML mode: summarises a Wikipedia page", async ({ page }) => {
  await page.getByLabel("Page or API URL").fill("https://en.wikipedia.org/wiki/Web_scraping");
  const button = page.getByRole("button", { name: /Summarize|Loading/ });
  await button.click();

  await expect(button).toHaveText("Loading...");
  await expect(button).toBeDisabled();

  const card = page.locator("article");
  await expect(card).toBeVisible({ timeout: AI_TIMEOUT });
  await expect(card).toContainText("Summarised from: Web page");
  await expect(card.getByRole("heading", { level: 2 })).toContainText("Web scraping");
  expect(await card.getByRole("listitem").count()).toBeGreaterThanOrEqual(3);
  await expect(button).toBeEnabled();
  await expect(button).toHaveText("Summarize");

  await page.screenshot({ path: "docs/screenshots/html-mode.png", fullPage: true });
});

test("JSON mode: summarises a JSON API response", async ({ page }) => {
  await page.getByLabel("Page or API URL").fill("https://jsonplaceholder.typicode.com/users");
  await page.getByRole("button", { name: "Summarize" }).click();

  const card = page.locator("article");
  await expect(card).toBeVisible({ timeout: AI_TIMEOUT });
  await expect(card).toContainText("Summarised from: JSON API");
  expect(await card.getByRole("listitem").count()).toBeGreaterThanOrEqual(3);

  await page.screenshot({ path: "docs/screenshots/json-mode.png", fullPage: true });
});

test("blocked URL: 127.0.0.1 shows the blocked error and no summary card", async ({ page }) => {
  await page.getByLabel("Page or API URL").fill("http://127.0.0.1");
  await page.getByRole("button", { name: "Summarize" }).click();

  await expect(page.locator("#form-error")).toContainText("private or local network and is blocked", {
    timeout: 20_000,
  });
  await expect(page.locator("article")).toHaveCount(0);
});

test("Enter key submits the form", async ({ page }) => {
  const input = page.getByLabel("Page or API URL");
  // A blocked URL keeps this test fast and avoids using AI quota.
  await input.fill("http://127.0.0.1");
  const request = page.waitForRequest(
    (req) => req.url().includes("/api/summarize") && req.method() === "POST",
  );
  await input.press("Enter");

  expect((await request).postDataJSON()).toEqual({ url: "http://127.0.0.1" });
  await expect(page.locator("#form-error")).toBeVisible({ timeout: 20_000 });
});
