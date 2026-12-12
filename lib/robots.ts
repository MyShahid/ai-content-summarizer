import robotsParser from "robots-parser";
import { readLimited } from "./fetch-page";
import { assertPublicUrl } from "./ssrf";

export const REPO_URL = "https://github.com/MyShahid/ai-content-summarizer";
export const BOT_USER_AGENT = `AIContentSummarizer/1.0 (+${REPO_URL})`;
export const ROBOTS_TIMEOUT_MS = 5_000;
export const ROBOTS_MAX_BYTES = 500 * 1024;
const ROBOTS_MAX_REDIRECTS = 3;

export type RobotsResult = "allowed" | "disallowed" | "not found";

/**
 * Fetches <origin>/robots.txt with the same SSRF rules as the main fetch:
 * every hop is checked, redirects are manual (max 3), 5 second timeout, 500 KB cap.
 * Returns null when the file is missing, unreachable or blocked.
 */
export async function fetchRobotsTxt(pageUrl: URL): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ROBOTS_TIMEOUT_MS);
  try {
    let current = new URL("/robots.txt", pageUrl.origin);
    for (let hop = 0; hop <= ROBOTS_MAX_REDIRECTS; hop++) {
      await assertPublicUrl(current);
      const response = await fetch(current, {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        cache: "no-store",
        headers: { "User-Agent": BOT_USER_AGENT, Accept: "text/plain,*/*;q=0.5" },
      });
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        await response.body?.cancel().catch(() => {});
        if (!location) return null;
        const next = new URL(location, current);
        if (next.protocol !== "http:" && next.protocol !== "https:") return null;
        current = next;
        continue;
      }
      if (response.status !== 200) {
        await response.body?.cancel().catch(() => {});
        return null;
      }
      const body = await readLimited(response, ROBOTS_MAX_BYTES);
      return body.text;
    }
    return null;
  } catch {
    // Unreachable, timed out, or pointed at a private address: treat as "not found".
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Decides whether our bot may open the page, according to the site's robots.txt. */
export async function checkRobots(
  pageUrl: URL,
  fetchText: (url: URL) => Promise<string | null> = fetchRobotsTxt,
): Promise<RobotsResult> {
  const text = await fetchText(pageUrl);
  if (text === null) return "not found";
  const target = new URL(pageUrl);
  target.hash = "";
  const robots = robotsParser(new URL("/robots.txt", pageUrl.origin).toString(), text);
  return robots.isAllowed(target.toString(), BOT_USER_AGENT) === false ? "disallowed" : "allowed";
}
