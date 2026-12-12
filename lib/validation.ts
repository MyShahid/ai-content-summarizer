import { z } from "zod";

export const MAX_URL_LENGTH = 2048;

/** Returns an error message for a URL string, or null if it is acceptable. */
export function checkUrl(value: string): string | null {
  const input = value.trim();
  if (!input) return "Please enter a URL.";
  if (input.length > MAX_URL_LENGTH) {
    return `URL is too long (max ${MAX_URL_LENGTH} characters).`;
  }
  let parsed: URL;
  try {
    parsed = new URL(input);
  } catch {
    return "That does not look like a valid URL. Include http:// or https://.";
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return "Only http and https URLs are supported.";
  }
  if (!parsed.hostname) return "The URL must include a hostname.";
  if (parsed.username || parsed.password) {
    return "URLs with embedded credentials are not allowed.";
  }
  return null;
}

export const summarizeRequestSchema = z.object({
  url: z
    .string()
    .trim()
    .min(1, "Please enter a URL.")
    .max(MAX_URL_LENGTH, `URL is too long (max ${MAX_URL_LENGTH} characters).`)
    .superRefine((value, ctx) => {
      const problem = checkUrl(value);
      if (problem) ctx.addIssue({ code: "custom", message: problem });
    }),
});

export type SummarizeRequest = z.infer<typeof summarizeRequestSchema>;
