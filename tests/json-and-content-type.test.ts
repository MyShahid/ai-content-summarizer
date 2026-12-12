import { describe, expect, it } from "vitest";
import { classifyContentTypeHeader, detectContentKind } from "@/lib/content-type";
import { MAX_JSON_CHARS, prepareJson } from "@/lib/json-mode";
import { createRateLimiter } from "@/lib/rate-limit";

describe("JSON mode: prepareJson", () => {
  it("pretty-prints valid JSON", () => {
    const out = prepareJson('{"a":1,"b":[1,2]}');
    expect(out.truncated).toBe(false);
    expect(out.pretty).toBe('{\n  "a": 1,\n  "b": [\n    1,\n    2\n  ]\n}');
  });

  it("throws a 400 AppError on invalid JSON", () => {
    expect(() => prepareJson("{not json")).toThrow(/could not be parsed/);
    try {
      prepareJson("{not json");
    } catch (e) {
      expect((e as { status: number }).status).toBe(400);
    }
  });

  it("truncates long JSON to about 15,000 characters and flags it", () => {
    const big = JSON.stringify(Array.from({ length: 2000 }, (_, i) => ({ id: i, name: `item-${i}` })));
    const out = prepareJson(big);
    expect(out.truncated).toBe(true);
    expect(out.pretty.length).toBe(MAX_JSON_CHARS);
  });
});

describe("content-type detection", () => {
  it.each([
    ["text/html; charset=utf-8", "html"],
    ["application/xhtml+xml", "html"],
    ["application/json", "json"],
    ["application/json; charset=utf-8", "json"],
    ["application/vnd.github+json", "json"],
    ["image/png", "unsupported"],
    ["application/pdf", "unsupported"],
    ["application/octet-stream", "unsupported"],
    ["text/plain", "maybe"],
    [null, "maybe"],
  ])("header %s -> %s", (header, expected) => {
    expect(classifyContentTypeHeader(header)).toBe(expected);
  });

  it("detects html and json from headers regardless of body", () => {
    expect(detectContentKind("text/html", "<p>hi</p>")).toBe("html");
    expect(detectContentKind("application/json", "{}")).toBe("json");
  });

  it("sniffs JSON when the header is text/plain or missing", () => {
    expect(detectContentKind("text/plain", '[{"id":1}]')).toBe("json");
    expect(detectContentKind(null, '{"ok":true}')).toBe("json");
  });

  it("treats non-JSON plain text and binary types as unsupported", () => {
    expect(detectContentKind("text/plain", "just some text")).toBe("unsupported");
    expect(detectContentKind("image/jpeg", "ÿØ")).toBe("unsupported");
  });
});

describe("rate limiter", () => {
  it("allows 10 requests per window and then returns not allowed", () => {
    const check = createRateLimiter(10, 60_000);
    for (let i = 0; i < 10; i++) expect(check("1.2.3.4", 0).allowed).toBe(true);
    const blocked = check("1.2.3.4", 1000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBe(59);
    expect(check("5.6.7.8", 1000).allowed).toBe(true);
    expect(check("1.2.3.4", 60_001).allowed).toBe(true);
  });
});
