// Local-only demo of Hidden API mode. Not part of `npm run test:e2e`.
// Run with: npm run demo:hidden-api   (uses playwright.hidden-api-demo.config.ts)
// To run only some sites (no video, no robots case, other output kept):
//   DEMO_ONLY=crates-io,react-shopping-cart npm run demo:hidden-api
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
  { name: "react-shopping-cart", url: "https://react-shopping-cart-67954.firebaseapp.com/" },
  { name: "crates-io", url: "https://crates.io/crates?sort=downloads" },
  { name: "ashby-jobs", url: "https://jobs.ashbyhq.com/ashby" },
];
const BLOCKED_SITE = {
  name: "scrapingcourse-ecommerce-robots-blocked",
  url: "https://www.scrapingcourse.com/ecommerce/",
};

const ONLY = (process.env.DEMO_ONLY ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
const FULL_RUN = ONLY.length === 0;
const sitesToRun = FULL_RUN ? SITES : SITES.filter((s) => ONLY.includes(s.name));

// Hidden API mode allows 3 requests per minute per IP. Before a 4th call inside
// one window, wait until the oldest of the last 3 calls is over 65 seconds old.
const hiddenCalls: number[] = [];
async function respectRateLimit(page: Page) {
  if (hiddenCalls.length < 3) return;
  const wait = hiddenCalls[hiddenCalls.length - 3] + 65_000 - Date.now();
  if (wait > 0) await page.waitForTimeout(wait);
}

async function submitHidden(page: Page, url: string) {
  await respectRateLimit(page);
  await page.goto("/");
  await page.getByText("Hidden API (slower)").click();
  await page.getByLabel("Page or API URL").fill(url);
  const response = page.waitForResponse(
    (r) => r.url().endsWith("/api/summarize") && r.request().method() === "POST",
    { timeout: AI_TIMEOUT },
  );
  hiddenCalls.push(Date.now());
  await page.getByRole("button", { name: "Summarize" }).click();
  await expect(page.getByText("Opening page in browser...")).toBeVisible();
  return response;
}

function write(dir: string, file: string, content: string) {
  fs.writeFileSync(path.join(dir, file), content.endsWith("\n") ? content : content + "\n", "utf-8");
}

test("Hidden API demo: sites plus a robots.txt block", async ({ browser, request, baseURL }) => {
  expect(sitesToRun.length, `DEMO_ONLY matched no site: ${ONLY.join(",")}`).toBeGreaterThan(0);
  if (FULL_RUN) fs.rmSync(OUT, { recursive: true, force: true });
  const videoTmp = path.join(OUT, ".video-tmp");
  const viewport = { width: 1280, height: 800 };
  // One context for the whole run, so Playwright records one video (full runs only).
  const context = await browser.newContext({
    baseURL,
    viewport,
    ...(FULL_RUN ? { recordVideo: { dir: videoTmp, size: viewport } } : {}),
  });
  const page = await context.newPage();

  try {
    for (const site of sitesToRun) {
      const dir = path.join(OUT, site.name);
      fs.rmSync(dir, { recursive: true, force: true });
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

      // Save the captured endpoint's JSON (fetched once more with GET), pretty-printed, first 200 lines.
      // Some endpoints (for example GraphQL) only answer the POST the page sent; note that instead.
      const api = await request.get(data.apiUrl, { headers: { "User-Agent": BOT_USER_AGENT, Accept: "application/json" } });
      const parsed = api.status() === 200 ? await api.json().catch(() => null) : null;
      write(
        dir,
        "api-response.json",
        parsed !== null
          ? JSON.stringify(parsed, null, 2).split("\n").slice(0, 200).join("\n")
          : JSON.stringify({ note: `A plain GET to this endpoint returned HTTP ${api.status()} or no JSON. The page calls it with POST.` }, null, 2),
      );
    }

    if (FULL_RUN) {
      const dir = path.join(OUT, BLOCKED_SITE.name);
      fs.mkdirSync(dir, { recursive: true });
      const response = await submitHidden(page, BLOCKED_SITE.url);
      const data = await response.json();
      expect(response.status()).toBe(403);
      await expect(page.locator("#form-error")).toHaveText(ROBOTS_MESSAGE);
      await expect(page.locator("article")).toHaveCount(0);
      await page.screenshot({ path: path.join(dir, "robots-blocked.png"), fullPage: true });
      write(dir, "app-response.json", JSON.stringify({ status: response.status(), ...data }, null, 2));
    }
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
