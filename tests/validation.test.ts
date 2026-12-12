import { describe, expect, it } from "vitest";
import { checkUrl, MAX_URL_LENGTH, summarizeRequestSchema } from "@/lib/validation";

describe("URL validation", () => {
  it("accepts http and https URLs", () => {
    expect(checkUrl("https://example.com/page")).toBeNull();
    expect(checkUrl("http://example.com")).toBeNull();
    expect(summarizeRequestSchema.safeParse({ url: "https://example.com" }).success).toBe(true);
  });

  it("rejects empty input", () => {
    expect(checkUrl("   ")).toMatch(/enter a url/i);
    expect(summarizeRequestSchema.safeParse({ url: "" }).success).toBe(false);
  });

  it("rejects non-URLs and missing scheme", () => {
    expect(checkUrl("not a url")).toMatch(/valid url/i);
    expect(checkUrl("example.com")).toMatch(/valid url/i);
  });

  it("rejects other schemes", () => {
    for (const url of ["ftp://example.com", "file:///etc/passwd", "javascript:alert(1)", "data:text/html,hi"]) {
      expect(checkUrl(url)).toMatch(/only http and https/i);
      expect(summarizeRequestSchema.safeParse({ url }).success).toBe(false);
    }
  });

  it("rejects URLs longer than the limit", () => {
    const long = "https://example.com/" + "a".repeat(MAX_URL_LENGTH);
    expect(checkUrl(long)).toMatch(/too long/i);
    expect(summarizeRequestSchema.safeParse({ url: long }).success).toBe(false);
  });

  it("rejects embedded credentials", () => {
    expect(checkUrl("https://user:pass@example.com")).toMatch(/credentials/i);
  });

  it("rejects wrong body shapes", () => {
    expect(summarizeRequestSchema.safeParse({}).success).toBe(false);
    expect(summarizeRequestSchema.safeParse({ url: 123 }).success).toBe(false);
  });
});
