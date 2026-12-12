// Local-only demo of Hidden API mode. Not part of `npm run test:e2e`.
// Run with: npm run demo:hidden-api   (uses playwright.hidden-api-demo.config.ts)
import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { BOT_USER_AGENT } from "../lib/robots";

const OUT = path.join(process.cwd(), "demo-output", "hidden-api");
const AI_TIMEOUT = 90_000;
const ROBOTS_MESSAGE = "This site does not allow automated access to this page (robots.txt).";

const SITES = [
  { name: "quotes-toscrape", url: "https://quotes.toscrape.com/scroll" },
  { name: "scrapethissite-ajax", url: "https://www.scrapethissite.com/pages/ajax-javascript/#2015" },
  { name: "scrapingcourse-js-rendering", url: "https://www.scrapingcourse.com/javascript-rendering" },
];
const BLOCKED_SITE = {
  name: "scrapingcourse-ecommerce-robots-blocked",
  url: "https://www.scrapingcourse.com/ecommerce/",
};

let firstHiddenCall = 0;

async function submitHidden(page: Page, url: string) {
  await page.goto("/");
  await page.getByText("Hidden API (slower)").click();
  await page.getByLabel("Page or API URL").fill(url);
  const response = page.waitForResponse(
    (r) => r.url().endsWith("/api/summarize") && r.request().method() === "POST",
    { timeout: AI_TIMEOUT },
  );
  if (!firstHiddenCall) firstHiddenCall = Date.now();
  await page.getByRole("button", { name: "Summarize" }).click();
  await expect(page.getByText("Opening page in browser...")).toBeVisible();
  return response;
}

function write(dir: string, file: string, content: string) {
  fs.writeFileSync(path.join(dir, file), content.endsWith("\n") ? content : content + "\n", "utf-8");
}

test("Hidden API demo: 3 sites plus a robots.txt block", async ({ browser, request, baseURL }) => {
  fs.rmSync(OUT, { recursive: true, force: true });
  const videoTmp = path.join(OUT, ".video-tmp");
  const viewport = { width: 1280, height: 800 };
  // One context for the whole run, so Playwright records one video.
  const context = await browser.newContext({ baseURL, viewport, recordVideo: { dir: videoTmp, size: viewport } });
  const page = await context.newPage();

  try {
    for (const site of SITES) {
      const dir = path.join(OUT, site.name);
      fs.mkdirSync(dir, { recursive: true });

      const response = await submitHidden(page, site.url);
      const data = await response.json();
      expect(response.status(), JSON.stringify(data)).toBe(200);

      const card = page.locator("article");
      await expect(card).toContainText("Summarised from: Hidden API");
      await expect(card.getByTestId("api-url")).toHaveText(data.apiUrl);
      await page.screenshot({ path: path.join(dir, "result.png"), fullPage: true });

      write(dir, "api-url.txt", data.apiUrl);
      write(dir, "app-response.json", JSON.stringify(data, null, 2));
      write(
        dir,
        "summary.txt",
        [`Page: ${site.url}`, `API: ${data.apiUrl}`, `robots.txt: ${data.robots}`, `JSON calls captured: ${data.capturedCount}`, "", data.summary, "", ...data.keyPoints.map((p: string) => `- ${p}`)].join("\n"),
      );

      // Save the captured endpoint's JSON (fetched once more), pretty-printed, first 200 lines.
      const api = await request.get(data.apiUrl, { headers: { "User-Agent": BOT_USER_AGENT, Accept: "application/json" } });
      expect(api.status()).toBe(200);
      const pretty = JSON.stringify(await api.json(), null, 2).split("\n");
      write(dir, "api-response.json", pretty.slice(0, 200).join("\n"));
    }

    // Hidden API mode allows 3 requests per minute per IP. Wait for the window to reset.
    // The timer starts at the first Summarize click.
    const wait = firstHiddenCall + 65_000 - Date.now();
    if (wait > 0) await page.waitForTimeout(wait);

    const dir = path.join(OUT, BLOCKED_SITE.name);
    fs.mkdirSync(dir, { recursive: true });
    const response = await submitHidden(page, BLOCKED_SITE.url);
    const data = await response.json();
    expect(response.status()).toBe(403);
    await expect(page.locator("#form-error")).toHaveText(ROBOTS_MESSAGE);
    await expect(page.locator("article")).toHaveCount(0);
    await page.screenshot({ path: path.join(dir, "robots-blocked.png"), fullPage: true });
    write(dir, "app-response.json", JSON.stringify({ status: response.status(), ...data }, null, 2));
  } finally {
    await context.close();
    const video = page.video();
    if (video) {
      fs.mkdirSync(path.join(OUT, "video"), { recursive: true });
      await video.saveAs(path.join(OUT, "video", "hidden-api-demo.webm"));
    }
    fs.rmSync(videoTmp, { recursive: true, force: true });
  }
});
