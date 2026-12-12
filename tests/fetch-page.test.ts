import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchPage, MAX_RESPONSE_BYTES } from "@/lib/fetch-page";

// Public IP literals are used so no real DNS lookup or network call happens.
const START = "http://93.184.216.34/start";

function redirect(location: string) {
  return new Response(null, { status: 302, headers: { location } });
}

afterEach(() => vi.unstubAllGlobals());

describe("fetchPage redirects and limits (mocked fetch)", () => {
  it("re-checks redirect targets and blocks a redirect to a private IP", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(redirect("http://127.0.0.1/admin"));
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchPage(START)).rejects.toThrow(/private or local network/);
    expect(fetchMock).toHaveBeenCalledTimes(1); // the private target is never requested
  });

  it("blocks a redirect to the cloud metadata address", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(redirect("http://169.254.169.254/latest/meta-data")));
    await expect(fetchPage(START)).rejects.toThrow(/private or local network/);
  });

  it("follows up to 3 redirects, then gives up", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => redirect("http://93.184.216.34/next"));
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchPage(START)).rejects.toThrow(/Too many redirects/);
    expect(fetchMock).toHaveBeenCalledTimes(4); // original + 3 redirects
  });

  it("follows a valid redirect and reports the final URL", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(redirect("/final"))
        .mockResolvedValueOnce(new Response("<p>hi</p>", { headers: { "content-type": "text/html" } })),
    );
    const page = await fetchPage(START);
    expect(page.finalUrl).toBe("http://93.184.216.34/final");
    expect(page.body).toBe("<p>hi</p>");
  });

  it("uses manual redirect mode and sends a User-Agent", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("{}", { headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    await fetchPage(START);
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(init.redirect).toBe("manual");
    expect((init.headers as Record<string, string>)["User-Agent"]).toMatch(/Mozilla/);
  });

  it("stops reading after 2 MB", async () => {
    const big = "a".repeat(MAX_RESPONSE_BYTES + 500_000);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(big, { headers: { "content-type": "text/html" } })));
    const page = await fetchPage(START);
    expect(page.bytesTruncated).toBe(true);
    expect(page.body.length).toBe(MAX_RESPONSE_BYTES);
  });

  it("returns clear errors for non-200, empty and unsupported responses", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("nope", { status: 500 })));
    await expect(fetchPage(START)).rejects.toThrow(/HTTP 500/);

    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("", { headers: { "content-type": "text/html" } })));
    await expect(fetchPage(START)).rejects.toThrow(/empty response/);

    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("x", { headers: { "content-type": "image/png" } })));
    await expect(fetchPage(START)).rejects.toThrow(/Unsupported content type/);
  });

  it("maps an abort to a timeout error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(
        (_url: unknown, init: RequestInit) =>
          new Promise((_, reject) => {
            init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
          }),
      ),
    );
    vi.useFakeTimers();
    const pending = fetchPage(START).catch((e: Error) => e);
    await vi.advanceTimersByTimeAsync(10_001);
    vi.useRealTimers();
    expect(((await pending) as Error).message).toMatch(/too long/);
  });
});
