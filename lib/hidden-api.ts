// Hidden API mode (local only). Opens the page in headless Chromium, watches the
// network for JSON API calls the page makes, picks the most useful one and summarises it.
// Playwright is a devDependency and is loaded with a dynamic import only when this mode runs.
import type { Browser, BrowserContext, Route } from "playwright";
import { buildMessages, summarizeWithGroq, type AiSummary } from "./ai";
import { AppError } from "./errors";
import { prepareJson } from "./json-mode";
import { BOT_USER_AGENT, checkRobots, type RobotsResult } from "./robots";
import { assertPublicUrl } from "./ssrf";

export const HIDDEN_API_TOTAL_MS = 20_000;
export const MAX_CAPTURED = 20;
export const MAX_JSON_BYTES = 1024 * 1024;
const MAX_HOPS = 3;

export const TRACKING_DOMAINS = [
  "google-analytics.com",
  "analytics.google.com",
  "doubleclick.net",
  "segment.com",
  "segment.io",
  "hotjar.com",
  "hotjar.io",
  "sentry.io",
];
const BLOCKED_RESOURCE_TYPES = new Set(["image", "font", "media"]);
const BLOCKED_BY_SITE_STATUSES = new Set([401, 403, 429, 503]);

export const ROBOTS_DISALLOWED_MESSAGE =
  "This site does not allow automated access to this page (robots.txt).";

export interface CapturedJson {
  url: string;
  body: string;
}

export interface CaptureResult {
  captured: CapturedJson[];
  /** HTTP status of the main page, or null if it never loaded. */
  mainStatus: number | null;
  timedOut: boolean;
  navigationFailed: boolean;
}

export interface HiddenApiResult {
  source: "hidden-api";
  title: string;
  url: string;
  apiUrl: string;
  capturedCount: number;
  robots: "allowed" | "not found";
  summary: string;
  keyPoints: string[];
  truncated: boolean;
}

// ---------- Pure helpers (unit tested) ----------

export function isTrackingHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  return TRACKING_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`));
}

export function isJsonContentType(contentType: string | null | undefined): boolean {
  return (contentType ?? "").split(";")[0].trim().toLowerCase() === "application/json";
}

/** The capture filter: JSON content type, HTTP 200, under 1 MB, not a tracking domain. */
export function shouldKeepResponse(input: {
  url: string;
  status: number;
  contentType: string | null | undefined;
  size: number;
}): boolean {
  let host: string;
  try {
    host = new URL(input.url).hostname;
  } catch {
    return false;
  }
  return (
    input.status === 200 &&
    isJsonContentType(input.contentType) &&
    input.size > 0 &&
    input.size < MAX_JSON_BYTES &&
    !isTrackingHost(host)
  );
}

function siteKey(hostname: string): string {
  return hostname.toLowerCase().split(".").slice(-2).join(".");
}

/** Counts primitive values and notes whether the JSON holds a list of records. */
function measure(value: unknown, stats = { leaves: 0, recordList: false }, depth = 0) {
  if (stats.leaves > 10_000 || depth > 50) return stats;
  if (Array.isArray(value)) {
    if (value.length >= 2 && value.every((v) => v !== null && typeof v === "object")) {
      stats.recordList = true;
    }
    for (const v of value) measure(v, stats, depth + 1);
  } else if (value !== null && typeof value === "object") {
    for (const v of Object.values(value)) measure(v, stats, depth + 1);
  } else {
    stats.leaves += 1;
  }
  return stats;
}

/**
 * Picks the most useful JSON response: lists of records score highest, then
 * responses from the same site as the page, then the amount of data.
 * Bodies that do not parse or hold almost nothing are skipped.
 */
export function pickBestJson(captured: CapturedJson[], pageUrl: URL): CapturedJson | null {
  const pageSite = siteKey(pageUrl.hostname);
  let best: { item: CapturedJson; score: number } | null = null;
  for (const item of captured) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(item.body);
    } catch {
      continue;
    }
    const stats = measure(parsed);
    if (stats.leaves < 3) continue;
    let sameSite = false;
    try {
      sameSite = siteKey(new URL(item.url).hostname) === pageSite;
    } catch {
      /* keep false */
    }
    const score = Math.min(stats.leaves, 2_000) + (stats.recordList ? 5_000 : 0) + (sameSite ? 2_500 : 0);
    if (!best || score > best.score) best = { item, score };
  }
  return best?.item ?? null;
}

// ---------- Browser capture ----------

export type LaunchBrowser = () => Promise<Browser>;
export type UrlCheck = (url: URL) => Promise<boolean>;

const defaultIsPublic: UrlCheck = (url) =>
  assertPublicUrl(url).then(
    () => true,
    () => false,
  );

export const defaultLaunch: LaunchBrowser = async () => {
  let playwright: typeof import("playwright");
  try {
    playwright = await import("playwright");
  } catch {
    throw new AppError(500, "Hidden API mode needs Playwright. Run npm install, then npx playwright install chromium.");
  }
  try {
    return await playwright.chromium.launch({
      headless: true,
      // Stop WebRTC from reaching local network addresses directly.
      args: ["--force-webrtc-ip-handling-policy=disable_non_proxied_udp"],
    });
  } catch {
    throw new AppError(500, "Could not start the headless browser. Run npx playwright install chromium.");
  }
};

/**
 * Opens the page in a fresh headless browser context and records JSON responses.
 * Every request goes through a route handler that blocks images, fonts, media and
 * tracking domains, and fetches the request from Node itself, following redirects
 * manually so each hop is checked against private and local addresses.
 * (Chromium does not send redirect hops through Playwright's route handler.)
 */
export async function captureJsonCalls(
  pageUrl: URL,
  options: { launch?: LaunchBrowser; isPublic?: UrlCheck; totalMs?: number } = {},
): Promise<CaptureResult> {
  const launch = options.launch ?? defaultLaunch;
  const rawIsPublic = options.isPublic ?? defaultIsPublic;
  const deadline = Date.now() + (options.totalMs ?? HIDDEN_API_TOTAL_MS);
  const remaining = () => Math.max(1, deadline - Date.now());

  const hostChecks = new Map<string, Promise<boolean>>();
  const isPublic = (url: URL) => {
    const key = url.hostname;
    let check = hostChecks.get(key);
    if (!check) {
      check = rawIsPublic(url);
      hostChecks.set(key, check);
    }
    return check;
  };

  const captured: CapturedJson[] = [];
  let browser: Browser | undefined;
  let context: BrowserContext | undefined;

  async function handleRoute(route: Route) {
    try {
      const request = route.request();
      if (BLOCKED_RESOURCE_TYPES.has(request.resourceType())) return await route.abort("blockedbyclient");

      let url = new URL(request.url());
      let method = request.method();
      let postData = request.postDataBuffer() ?? undefined;
      for (let hop = 0; ; hop++) {
        if (url.protocol !== "http:" && url.protocol !== "https:") return await route.abort("blockedbyclient");
        if (isTrackingHost(url.hostname)) return await route.abort("blockedbyclient");
        if (!(await isPublic(url))) return await route.abort("blockedbyclient");

        const response = await route.fetch({
          url: url.toString(),
          method,
          postData,
          maxRedirects: 0,
          timeout: remaining(),
        });
        const status = response.status();
        const location = response.headers()["location"];
        if (status >= 300 && status < 400 && location) {
          if (hop >= MAX_HOPS) return await route.abort("failed");
          url = new URL(location, url);
          if (status === 303 || ((status === 301 || status === 302) && method === "POST")) {
            method = "GET";
            postData = undefined;
          }
          continue;
        }

        const body = await response.body();
        const contentType = response.headers()["content-type"];
        if (
          captured.length < MAX_CAPTURED &&
          shouldKeepResponse({ url: url.toString(), status, contentType, size: body.byteLength })
        ) {
          captured.push({ url: url.toString(), body: body.toString("utf-8") });
        }
        return await route.fulfill({ response, body });
      }
    } catch {
      await route.abort("failed").catch(() => {});
    }
  }

  let mainStatus: number | null = null;
  let timedOut = false;
  let navigationFailed = false;
  try {
    browser = await launch();
    context = await browser.newContext({
      acceptDownloads: false,
      serviceWorkers: "block",
      userAgent: BOT_USER_AGENT,
    });
    // WebSockets are not needed to find JSON API calls: never connect them.
    await context.routeWebSocket(/.*/, (ws) => ws.close());
    await context.route("**/*", handleRoute);
    const page = await context.newPage();
    try {
      const response = await page.goto(pageUrl.toString(), {
        waitUntil: "networkidle",
        timeout: remaining(),
      });
      mainStatus = response?.status() ?? null;
    } catch (err) {
      if (err instanceof Error && err.name === "TimeoutError") timedOut = true;
      else navigationFailed = true;
    }
    return { captured: [...captured], mainStatus, timedOut, navigationFailed };
  } finally {
    await context?.close().catch(() => {});
    await browser?.close().catch(() => {});
  }
}

// ---------- Orchestration ----------

export interface HiddenApiDeps {
  assertPublic: (url: URL) => Promise<void>;
  checkRobots: (url: URL) => Promise<RobotsResult>;
  capture: (url: URL) => Promise<CaptureResult>;
  summarize: (messages: ReturnType<typeof buildMessages>) => Promise<AiSummary>;
}

const defaultDeps: HiddenApiDeps = {
  assertPublic: (url) => assertPublicUrl(url),
  checkRobots: (url) => checkRobots(url),
  capture: (url) => captureJsonCalls(url),
  summarize: summarizeWithGroq,
};

/** SSRF check, then robots.txt, and only then the browser. */
export async function runHiddenApi(
  rawUrl: string,
  deps: HiddenApiDeps = defaultDeps,
): Promise<HiddenApiResult> {
  const pageUrl = new URL(rawUrl);
  await deps.assertPublic(pageUrl);

  const robots = await deps.checkRobots(pageUrl);
  if (robots === "disallowed") throw new AppError(403, ROBOTS_DISALLOWED_MESSAGE);

  const result = await deps.capture(pageUrl);
  if (result.captured.length === 0) {
    if (result.mainStatus !== null && BLOCKED_BY_SITE_STATUSES.has(result.mainStatus)) {
      throw new AppError(
        502,
        `The site blocked the headless browser (HTTP ${result.mainStatus}). Some sites refuse automated access.`,
      );
    }
    if (result.navigationFailed) {
      throw new AppError(502, "Could not open the page in the browser. The site may be down or blocking automated access.");
    }
    if (result.timedOut) {
      throw new AppError(504, `The page took too long to load in the browser (over ${HIDDEN_API_TOTAL_MS / 1000} seconds).`);
    }
    throw new AppError(422, "No JSON API calls were found while loading this page. Try Standard mode instead.");
  }

  const best = pickBestJson(result.captured, pageUrl);
  if (!best) {
    throw new AppError(422, "The page made JSON API calls, but none of them held usable data.");
  }

  const json = prepareJson(best.body);
  const ai = await deps.summarize(
    buildMessages("api", { url: best.url, content: json.pretty, truncated: json.truncated }),
  );
  return {
    source: "hidden-api",
    title: `Hidden API data from ${pageUrl.hostname}`,
    url: pageUrl.toString(),
    apiUrl: best.url,
    capturedCount: result.captured.length,
    robots,
    summary: ai.summary,
    keyPoints: ai.keyPoints,
    truncated: json.truncated,
  };
}
