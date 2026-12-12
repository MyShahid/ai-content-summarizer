import { afterEach, describe, expect, it, vi } from "vitest";
import { buildMessages, parseAiResponse, summarizeWithGroq } from "@/lib/ai";

describe("parseAiResponse", () => {
  it("parses well-formed JSON", () => {
    const out = parseAiResponse(JSON.stringify({ summary: "A page about cats.", keyPoints: ["Cats", "Purr", "Sleep"] }));
    expect(out).toEqual({ summary: "A page about cats.", keyPoints: ["Cats", "Purr", "Sleep"] });
  });

  it("parses JSON inside code fences", () => {
    const out = parseAiResponse('```json\n{"summary":"S","keyPoints":["a","b","c"]}\n```');
    expect(out.summary).toBe("S");
    expect(out.keyPoints).toEqual(["a", "b", "c"]);
  });

  it("parses JSON surrounded by prose", () => {
    const out = parseAiResponse('Here you go: {"summary":"S","keyPoints":["a"]} Hope it helps.');
    expect(out.summary).toBe("S");
  });

  it("strips bullet markers from key points and caps at 7", () => {
    const points = Array.from({ length: 10 }, (_, i) => `- point ${i}`);
    const out = parseAiResponse(JSON.stringify({ summary: "S", keyPoints: points }));
    expect(out.keyPoints).toHaveLength(7);
    expect(out.keyPoints[0]).toBe("point 0");
  });

  it("falls back to plain text with bullets when JSON is invalid", () => {
    const out = parseAiResponse("This page covers solar power.\n- Panels use sunlight\n- Costs are falling\n* Storage matters");
    expect(out.summary).toBe("This page covers solar power.");
    expect(out.keyPoints).toEqual(["Panels use sunlight", "Costs are falling", "Storage matters"]);
  });

  it("falls back when JSON has the wrong shape", () => {
    const out = parseAiResponse('{"foo": "bar"}');
    expect(out.summary).toBe('{"foo": "bar"}');
    expect(out.keyPoints).toEqual([]);
  });

  it("throws a friendly error on an empty reply", () => {
    expect(() => parseAiResponse("   ")).toThrow(/empty response/i);
  });
});

describe("buildMessages", () => {
  it("uses the API prompt and mentions truncation in api mode", () => {
    const msgs = buildMessages("api", { url: "https://x.test", content: "{}", truncated: true });
    expect(msgs[0].content).toContain("This is data returned by a web API");
    expect(msgs[0].content).toContain("5 to 7 short bullet points");
    expect(msgs[1].content).toMatch(/truncated/);
  });

  it("uses the page prompt in html mode", () => {
    const msgs = buildMessages("html", { title: "T", url: "https://x.test", content: "text", truncated: false });
    expect(msgs[0].content).toContain("3 to 5 key points");
    expect(msgs[1].content).not.toMatch(/truncated/);
  });
});

describe("summarizeWithGroq (mocked, no real API call)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("errors when no API key is configured", async () => {
    vi.stubEnv("GROQ_API_KEY", "");
    await expect(summarizeWithGroq([])).rejects.toThrow(/configuration/);
  });

  it("parses a mocked Groq reply and never leaks the key in errors", async () => {
    vi.stubEnv("GROQ_API_KEY", "test-key-123");
    const fetchMock = vi.fn().mockResolvedValue(
      Response.json({ choices: [{ message: { content: '{"summary":"OK","keyPoints":["x"]}' } }] }),
    );
    vi.stubGlobal("fetch", fetchMock);
    await expect(summarizeWithGroq([])).resolves.toEqual({ summary: "OK", keyPoints: ["x"] });
    expect(fetchMock).toHaveBeenCalledOnce();

    vi.spyOn(console, "error").mockImplementation(() => {});
    fetchMock.mockResolvedValue(new Response("bad test-key-123", { status: 500 }));
    const err = await summarizeWithGroq([]).catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).not.toContain("test-key-123");
  });
});
