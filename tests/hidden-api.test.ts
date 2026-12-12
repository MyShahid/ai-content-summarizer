import type { Browser } from "playwright";
import { describe, expect, it, vi } from "vitest";
import { AppError } from "@/lib/errors";
import {
  captureJsonCalls,
  type CaptureResult,
  type HiddenApiDeps,
  MAX_CAPTURED,
  MAX_JSON_BYTES,
  pickBestJson,
  ROBOTS_DISALLOWED_MESSAGE,
  runHiddenApi,
  shouldKeepResponse,
} from "@/lib/hidden-api";

const PAGE = "https://quotes.example.com/scroll";

describe("shouldKeepResponse (JSON filtering)", () => {
  const base = { url: "https://quotes.example.com/api/quotes", status: 200, contentType: "application/json", size: 500 };

  it("keeps a 200 application/json response under 1 MB", () => {
    expect(shouldKeepResponse(base)).toBe(true);
    expect(shouldKeepResponse({ ...base, contentType: "application/json; charset=utf-8" })).toBe(true);
  });

  it("drops other content types", () => {
    expect(shouldKeepResponse({ ...base, contentType: "text/html" })).toBe(false);
    expect(shouldKeepResponse({ ...base, contentType: "text/plain" })).toBe(false);
    expect(shouldKeepResponse({ ...base, contentType: undefined })).toBe(false);
  });

  it("drops non-200 statuses", () => {
    expect(shouldKeepResponse({ ...base, status: 204 })).toBe(false);
    expect(shouldKeepResponse({ ...base, status: 404 })).toBe(false);
  });

  it("drops bodies of 1 MB or more, and empty bodies", () => {
    expect(shouldKeepResponse({ ...base, size: MAX_JSON_BYTES })).toBe(false);
    expect(shouldKeepResponse({ ...base, size: 0 })).toBe(false);
  });

  it("drops tracking domains", () => {
    for (const url of [
      "https://www.google-analytics.com/g/collect",
      "https://stats.g.doubleclick.net/j/collect",
      "https://api.segment.io/v1/t",
      "https://cdn.segment.com/v1/projects/x/settings",
      "https://vars.hotjar.com/box",
      "https://o1.ingest.sentry.io/api/1/envelope/",
    ]) {
      expect(shouldKeepResponse({ ...base, url })).toBe(false);
    }
  });
});

describe("pickBestJson", () => {
  const pageUrl = new URL(PAGE);

  it("prefers a list of records over a small config object", () => {
    const config = { url: "https://quotes.example.com/config.json", body: JSON.stringify({ theme: "dark", v: 2, beta: false }) };
    const list = {
      url: "https://quotes.example.com/api/quotes",
      body: JSON.stringify([{ text: "a", author: "x" }, { text: "b", author: "y" }]),
    };
    expect(pickBestJson([config, list], pageUrl)?.url).toBe(list.url);
  });

  it("prefers the page's own site over a third-party API of similar size", () => {
    const rows = JSON.stringify([{ a: 1, b: 2 }, { a: 3, b: 4 }]);
    const third = { url: "https://widgets.other.net/api", body: rows };
    const own = { url: "https://api.example.com/rows", body: rows };
    expect(pickBestJson([third, own], pageUrl)?.url).toBe(own.url);
  });

  it("skips bodies that do not parse or hold almost nothing", () => {
    expect(pickBestJson([{ url: "https://a.example.com/x", body: "{bad" }, { url: "https://a.example.com/y", body: "{}" }], pageUrl)).toBeNull();
  });

  it("returns null for an empty list", () => {
    expect(pickBestJson([], pageUrl)).toBeNull();
  });
});

function makeDeps(overrides: Partial<HiddenApiDeps> = {}, order: string[] = []): HiddenApiDeps {
  const capture: CaptureResult = {
    captured: [{ url: "https://quotes.example.com/api/quotes?page=1", body: JSON.stringify({ quotes: [{ t: "a" }, { t: "b" }], page: 1 }) }],
    mainStatus: 200,
    timedOut: false,
    navigationFailed: false,
  };
  return {
    assertPublic: vi.fn(async () => {
      order.push("ssrf");
    }),
    checkRobots: vi.fn(async () => {
      order.push("robots");
      return "allowed" as const;
    }),
    capture: vi.fn(async () => {
      order.push("browser");
      return capture;
    }),
    summarize: vi.fn(async () => {
      order.push("ai");
      return { summary: "Quotes data.", keyPoints: ["one", "two", "three"] };
    }),
    ...overrides,
  };
}

describe("runHiddenApi (mocked browser, network and AI)", () => {
  it("runs SSRF, then robots.txt, then the browser, then the AI", async () => {
    const order: string[] = [];
    const result = await runHiddenApi(PAGE, makeDeps({}, order));
    expect(order).toEqual(["ssrf", "robots", "browser", "ai"]);
    expect(result).toMatchObject({
      source: "hidden-api",
      apiUrl: "https://quotes.example.com/api/quotes?page=1",
      capturedCount: 1,
      robots: "allowed",
      summary: "Quotes data.",
    });
  });

  it("never launches the browser when the SSRF check fails", async () => {
    const deps = makeDeps({
      assertPublic: vi.fn(async () => {
        throw new AppError(400, "That address points to a private or local network and is blocked.");
      }),
    });
    await expect(runHiddenApi("http://127.0.0.1/", deps)).rejects.toThrow(/private or local/);
    expect(deps.checkRobots).not.toHaveBeenCalled();
    expect(deps.capture).not.toHaveBeenCalled();
  });

  it("returns 403 and never launches the browser when robots.txt disallows the page", async () => {
    const deps = makeDeps({ checkRobots: vi.fn(async () => "disallowed" as const) });
    const err = await runHiddenApi(PAGE, deps).catch((e) => e);
    expect(err).toBeInstanceOf(AppError);
    expect(err.status).toBe(403);
    expect(err.message).toBe(ROBOTS_DISALLOWED_MESSAGE);
    expect(deps.capture).not.toHaveBeenCalled();
  });

  it("reports robots 'not found' when the file is missing", async () => {
    const result = await runHiddenApi(PAGE, makeDeps({ checkRobots: vi.fn(async () => "not found" as const) }));
    expect(result.robots).toBe("not found");
  });

  it.each([
    [{ mainStatus: 200, timedOut: false, navigationFailed: false }, 422, /No JSON API calls/],
    [{ mainStatus: null, timedOut: true, navigationFailed: false }, 504, /too long/],
    [{ mainStatus: 403, timedOut: false, navigationFailed: false }, 502, /blocked the headless browser/],
    [{ mainStatus: null, timedOut: false, navigationFailed: true }, 502, /Could not open the page/],
  ])("maps an empty capture %o to HTTP %i", async (state, status, message) => {
    const deps = makeDeps({ capture: vi.fn(async () => ({ captured: [], ...state })) });
    const err = await runHiddenApi(PAGE, deps).catch((e) => e);
    expect(err.status).toBe(status);
    expect(err.message).toMatch(message);
    expect(deps.summarize).not.toHaveBeenCalled();
  });
});

// ---------- Mocked browser for captureJsonCalls ----------

interface FakeResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
}
interface Outcome {
  url: string;
  aborted?: string;
  fulfilled?: boolean;
  fetched: string[];
}

function fakeBrowser(
  requests: { url: string; type?: string }[],
  responses: Record<string, FakeResponse>,
  opts: { gotoError?: Error } = {},
) {
  const outcomes: Outcome[] = [];
  const closed = { context: false, browser: false };
  let handler: ((route: unknown) => Promise<void>) | undefined;

  const page = {
    goto: async () => {
      for (const req of requests) {
        const outcome: Outcome = { url: req.url, fetched: [] };
        outcomes.push(outcome);
        await handler!({
          request: () => ({
            url: () => req.url,
            resourceType: () => req.type ?? "fetch",
            method: () => "GET",
            postDataBuffer: () => null,
          }),
          abort: async (reason?: string) => {
            outcome.aborted = reason ?? "failed";
          },
          fulfill: async () => {
            outcome.fulfilled = true;
          },
          fetch: async ({ url }: { url: string }) => {
            outcome.fetched.push(url);
            const r = responses[url];
            if (!r) throw new Error("no mock for " + url);
            return { status: () => r.status, headers: () => r.headers, body: async () => Buffer.from(r.body) };
          },
        });
      }
      if (opts.gotoError) throw opts.gotoError;
      return { status: () => 200 };
    },
  };
  const context = {
    routeWebSocket: async () => {},
    route: async (_pattern: string, h: (route: unknown) => Promise<void>) => {
      handler = h;
    },
    newPage: async () => page,
    close: async () => {
      closed.context = true;
    },
  };
  const browser = {
    newContext: async () => context,
    close: async () => {
      closed.browser = true;
    },
  };
  return { launch: async () => browser as unknown as Browser, outcomes, closed };
}

const json = (body: unknown): FakeResponse => ({
  status: 200,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});
// Hosts with "private" in the name are treated as private by this fake check.
const isPublic = async (u: URL) => !u.hostname.includes("private");

describe("captureJsonCalls (mocked browser)", () => {
  it("captures JSON, blocks images/fonts/media, tracking and private addresses, and closes the browser", async () => {
    const fake = fakeBrowser(
      [
        { url: PAGE, type: "document" },
        { url: "https://quotes.example.com/logo.png", type: "image" },
        { url: "https://quotes.example.com/font.woff2", type: "font" },
        { url: "https://quotes.example.com/clip.mp4", type: "media" },
        { url: "https://www.google-analytics.com/g/collect" },
        { url: "http://private.internal/secret.json" },
        { url: "https://quotes.example.com/api/quotes" },
      ],
      {
        [PAGE]: { status: 200, headers: { "content-type": "text/html" }, body: "<html></html>" },
        "https://quotes.example.com/api/quotes": json([{ q: 1 }, { q: 2 }]),
      },
    );
    const result = await captureJsonCalls(new URL(PAGE), { launch: fake.launch, isPublic });

    expect(result.captured.map((c) => c.url)).toEqual(["https://quotes.example.com/api/quotes"]);
    const byUrl = Object.fromEntries(fake.outcomes.map((o) => [o.url, o]));
    for (const blocked of [
      "https://quotes.example.com/logo.png",
      "https://quotes.example.com/font.woff2",
      "https://quotes.example.com/clip.mp4",
      "https://www.google-analytics.com/g/collect",
      "http://private.internal/secret.json",
    ]) {
      expect(byUrl[blocked].aborted).toBe("blockedbyclient");
      expect(byUrl[blocked].fetched).toEqual([]);
    }
    expect(byUrl[PAGE].fulfilled).toBe(true);
    expect(fake.closed).toEqual({ context: true, browser: true });
  });

  it("checks every redirect hop and blocks a redirect into a private address", async () => {
    const fake = fakeBrowser([{ url: "https://quotes.example.com/hop" }], {
      "https://quotes.example.com/hop": { status: 302, headers: { location: "http://private.internal/admin" }, body: "" },
    });
    const result = await captureJsonCalls(new URL(PAGE), { launch: fake.launch, isPublic });
    expect(fake.outcomes[0].fetched).toEqual(["https://quotes.example.com/hop"]);
    expect(fake.outcomes[0].aborted).toBe("blockedbyclient");
    expect(result.captured).toEqual([]);
  });

  it("records the final URL of a redirected JSON call", async () => {
    const fake = fakeBrowser([{ url: "https://quotes.example.com/old" }], {
      "https://quotes.example.com/old": { status: 301, headers: { location: "/api/v2" }, body: "" },
      "https://quotes.example.com/api/v2": json({ a: 1, b: 2, c: 3 }),
    });
    const result = await captureJsonCalls(new URL(PAGE), { launch: fake.launch, isPublic });
    expect(result.captured.map((c) => c.url)).toEqual(["https://quotes.example.com/api/v2"]);
  });

  it(`keeps at most ${MAX_CAPTURED} JSON responses`, async () => {
    const urls = Array.from({ length: 25 }, (_, i) => `https://quotes.example.com/api/${i}`);
    const fake = fakeBrowser(
      urls.map((url) => ({ url })),
      Object.fromEntries(urls.map((u) => [u, json({ id: u })])),
    );
    const result = await captureJsonCalls(new URL(PAGE), { launch: fake.launch, isPublic });
    expect(result.captured).toHaveLength(MAX_CAPTURED);
  });

  it("reports a timeout and still closes the browser", async () => {
    const timeout = Object.assign(new Error("Timeout 20000ms exceeded"), { name: "TimeoutError" });
    const fake = fakeBrowser([], {}, { gotoError: timeout });
    const result = await captureJsonCalls(new URL(PAGE), { launch: fake.launch, isPublic });
    expect(result.timedOut).toBe(true);
    expect(fake.closed).toEqual({ context: true, browser: true });
  });
});
