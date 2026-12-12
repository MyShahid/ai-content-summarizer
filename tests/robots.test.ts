import { afterEach, describe, expect, it, vi } from "vitest";
import { BOT_USER_AGENT, checkRobots, fetchRobotsTxt, ROBOTS_MAX_BYTES } from "@/lib/robots";

// Public IP literals keep these tests free of real DNS lookups and network calls.
const PAGE = new URL("http://93.184.216.34/shop/item?id=1#top");

afterEach(() => vi.unstubAllGlobals());

describe("checkRobots (mocked robots.txt)", () => {
  it("allows a path robots.txt does not disallow", async () => {
    const text = "User-agent: *\nDisallow: /admin/\n";
    expect(await checkRobots(PAGE, async () => text)).toBe("allowed");
  });

  it("disallows a path robots.txt blocks for all bots", async () => {
    const text = "User-agent: *\nDisallow: /shop/\n";
    expect(await checkRobots(PAGE, async () => text)).toBe("disallowed");
  });

  it("disallows when our own user agent is named", async () => {
    const text = "User-agent: AIContentSummarizer\nDisallow: /\n\nUser-agent: *\nAllow: /\n";
    expect(await checkRobots(PAGE, async () => text)).toBe("disallowed");
  });

  it("reports 'not found' and allows when robots.txt is missing or unreachable", async () => {
    expect(await checkRobots(PAGE, async () => null)).toBe("not found");
  });
});

describe("fetchRobotsTxt (mocked fetch)", () => {
  it("fetches <origin>/robots.txt with our bot user agent", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("User-agent: *\nDisallow:\n"));
    vi.stubGlobal("fetch", fetchMock);
    expect(await fetchRobotsTxt(PAGE)).toContain("User-agent");
    expect(String(fetchMock.mock.calls[0][0])).toBe("http://93.184.216.34/robots.txt");
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect((init.headers as Record<string, string>)["User-Agent"]).toBe(BOT_USER_AGENT);
    expect(init.redirect).toBe("manual");
  });

  it("returns null on 404", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("nope", { status: 404 })));
    expect(await fetchRobotsTxt(PAGE)).toBeNull();
  });

  it("returns null when the site is unreachable", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")));
    expect(await fetchRobotsTxt(PAGE)).toBeNull();
  });

  it("never follows a robots.txt redirect to a private address", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: "http://127.0.0.1/robots.txt" } }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await fetchRobotsTxt(PAGE)).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("caps the body at 500 KB", async () => {
    const big = "#".repeat(ROBOTS_MAX_BYTES + 10_000);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(big)));
    expect((await fetchRobotsTxt(PAGE))?.length).toBe(ROBOTS_MAX_BYTES);
  });
});
