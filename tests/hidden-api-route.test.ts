import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The real flow is replaced so no browser, network or Groq call can happen here.
vi.mock("@/lib/hidden-api", () => ({
  runHiddenApi: vi.fn(async (url: string) => ({ source: "hidden-api", url, apiUrl: url + "/api" })),
}));

import { POST } from "@/app/api/summarize/route";
import { runHiddenApi } from "@/lib/hidden-api";

function post(body: unknown, ip: string) {
  return POST(
    new Request("http://localhost/api/summarize", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": ip },
      body: JSON.stringify(body),
    }),
  );
}

const ORIGINAL = process.env.HIDDEN_API_ENABLED;

beforeEach(() => vi.mocked(runHiddenApi).mockClear());
afterEach(() => {
  if (ORIGINAL === undefined) delete process.env.HIDDEN_API_ENABLED;
  else process.env.HIDDEN_API_ENABLED = ORIGINAL;
});

describe("POST /api/summarize with mode hidden-api", () => {
  it.each([undefined, "false", "1", "TRUE"])("returns 404 when HIDDEN_API_ENABLED is %s", async (value) => {
    if (value === undefined) delete process.env.HIDDEN_API_ENABLED;
    else process.env.HIDDEN_API_ENABLED = value;
    const res = await post({ url: "https://quotes.toscrape.com/scroll", mode: "hidden-api" }, `10.0.0.${value?.length ?? 0}`);
    expect(res.status).toBe(404);
    expect(runHiddenApi).not.toHaveBeenCalled();
  });

  it("runs the hidden API flow when the flag is exactly true", async () => {
    process.env.HIDDEN_API_ENABLED = "true";
    const res = await post({ url: "https://quotes.toscrape.com/scroll", mode: "hidden-api" }, "10.1.0.1");
    expect(res.status).toBe(200);
    expect((await res.json()).source).toBe("hidden-api");
    expect(runHiddenApi).toHaveBeenCalledWith("https://quotes.toscrape.com/scroll");
  });

  it("validates the URL before the flow runs", async () => {
    process.env.HIDDEN_API_ENABLED = "true";
    const res = await post({ url: "ftp://example.com", mode: "hidden-api" }, "10.2.0.1");
    expect(res.status).toBe(400);
    expect(runHiddenApi).not.toHaveBeenCalled();
  });

  it("rate limits hidden API mode to 3 requests per minute per IP", async () => {
    process.env.HIDDEN_API_ENABLED = "true";
    const statuses = [];
    for (let i = 0; i < 4; i++) {
      statuses.push((await post({ url: "https://quotes.toscrape.com/scroll", mode: "hidden-api" }, "10.3.0.1")).status);
    }
    expect(statuses).toEqual([200, 200, 200, 429]);
    expect(runHiddenApi).toHaveBeenCalledTimes(3);
  });
});
