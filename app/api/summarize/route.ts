// Runs on the Node.js runtime (the default). With Cache Components enabled,
// Next.js does not allow an explicit `export const runtime` here.
import { buildMessages, summarizeWithGroq } from "@/lib/ai";
import { detectContentKind } from "@/lib/content-type";
import { AppError } from "@/lib/errors";
import { extractMainText, MIN_TEXT_LENGTH, truncateText } from "@/lib/extract";
import { isHiddenApiEnabled } from "@/lib/feature-flags";
import { fetchPage, unsupportedTypeError } from "@/lib/fetch-page";
import { runHiddenApi } from "@/lib/hidden-api";
import { prepareJson } from "@/lib/json-mode";
import { clientIp, createRateLimiter } from "@/lib/rate-limit";
import { summarizeRequestSchema } from "@/lib/validation";

const MAX_MODEL_CHARS = 12_000;
const rateLimit = createRateLimiter(10, 60_000);
// Hidden API mode opens a real browser, so it gets its own, stricter limit.
const hiddenApiRateLimit = createRateLimiter(3, 60_000);

function errorResponse(status: number, message: string, headers?: HeadersInit) {
  return Response.json({ error: message }, { status, headers });
}

export async function POST(request: Request) {
  try {
    const limit = rateLimit(clientIp(request.headers));
    if (!limit.allowed) {
      return errorResponse(429, "Too many requests. Please wait a minute and try again.", {
        "Retry-After": String(limit.retryAfterSeconds),
      });
    }

    let payload: unknown;
    try {
      payload = await request.json();
    } catch {
      return errorResponse(400, "Request body must be JSON like { \"url\": \"https://...\" }.");
    }

    const mode =
      payload !== null && typeof payload === "object" && "mode" in payload
        ? (payload as { mode?: unknown }).mode
        : undefined;
    if (mode === "hidden-api") {
      // Local-only feature: when the flag is off it does not exist.
      if (!isHiddenApiEnabled()) return errorResponse(404, "Not found.");
      const hiddenLimit = hiddenApiRateLimit(clientIp(request.headers));
      if (!hiddenLimit.allowed) {
        return errorResponse(429, "Hidden API mode allows 3 requests per minute. Please wait and try again.", {
          "Retry-After": String(hiddenLimit.retryAfterSeconds),
        });
      }
      const hiddenParsed = summarizeRequestSchema.safeParse(payload);
      if (!hiddenParsed.success) {
        return errorResponse(400, hiddenParsed.error.issues[0]?.message ?? "Invalid request.");
      }
      return Response.json(await runHiddenApi(hiddenParsed.data.url));
    }

    const parsed = summarizeRequestSchema.safeParse(payload);
    if (!parsed.success) {
      return errorResponse(400, parsed.error.issues[0]?.message ?? "Invalid request.");
    }

    const page = await fetchPage(parsed.data.url);
    const kind = detectContentKind(page.contentType, page.body);

    if (kind === "unsupported") throw unsupportedTypeError(page.contentType);

    if (kind === "json") {
      if (page.bytesTruncated) {
        throw new AppError(400, "The JSON response is larger than 2 MB and could not be parsed.");
      }
      const json = prepareJson(page.body);
      const ai = await summarizeWithGroq(
        buildMessages("api", { url: page.finalUrl, content: json.pretty, truncated: json.truncated }),
      );
      const host = new URL(page.finalUrl).hostname;
      return Response.json({
        source: "api",
        title: `JSON API response from ${host}`,
        url: page.finalUrl,
        summary: ai.summary,
        keyPoints: ai.keyPoints,
        truncated: json.truncated,
      });
    }

    const extracted = extractMainText(page.body);
    if (extracted.text.length < MIN_TEXT_LENGTH) {
      throw new AppError(
        422,
        "Not enough readable text on this page. It may rely on JavaScript to load its content.",
      );
    }
    const content = truncateText(extracted.text, MAX_MODEL_CHARS);
    const ai = await summarizeWithGroq(
      buildMessages("html", {
        title: extracted.title,
        url: page.finalUrl,
        content: content.text,
        truncated: content.truncated,
      }),
    );
    return Response.json({
      source: "html",
      title: extracted.title || new URL(page.finalUrl).hostname,
      url: page.finalUrl,
      summary: ai.summary,
      keyPoints: ai.keyPoints,
      truncated: content.truncated || page.bytesTruncated,
    });
  } catch (err) {
    if (err instanceof AppError) return errorResponse(err.status, err.message);
    console.error("Unexpected error in /api/summarize:", err instanceof Error ? err.message : "unknown");
    return errorResponse(500, "Something went wrong on our side. Please try again.");
  }
}
