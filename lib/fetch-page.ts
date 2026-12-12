import { AppError } from "./errors";
import { classifyContentTypeHeader } from "./content-type";
import { assertPublicUrl } from "./ssrf";

export const FETCH_TIMEOUT_MS = 10_000;
export const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
export const MAX_REDIRECTS = 3;

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 AIWebSummarizer/1.0";

export interface FetchedPage {
  finalUrl: string;
  contentType: string | null;
  body: string;
  /** True when the body was cut off at MAX_RESPONSE_BYTES. */
  bytesTruncated: boolean;
}

/** Reads at most maxBytes from a stream, then cancels it. */
export async function readLimited(
  response: Response,
  maxBytes: number,
): Promise<{ text: string; truncated: boolean }> {
  if (!response.body) return { text: "", truncated: false };
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let truncated = false;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (total + value.byteLength > maxBytes) {
      chunks.push(value.subarray(0, maxBytes - total));
      total = maxBytes;
      truncated = true;
      await reader.cancel().catch(() => {});
      break;
    }
    chunks.push(value);
    total += value.byteLength;
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { text: new TextDecoder("utf-8").decode(merged), truncated };
}

/**
 * Fetches a URL safely: SSRF checks on every hop, manual redirects (max 3),
 * a 10 second overall timeout and a 2 MB body cap.
 */
export async function fetchPage(rawUrl: string): Promise<FetchedPage> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    let current = new URL(rawUrl);
    for (let hop = 0; ; hop++) {
      await assertPublicUrl(current);

      let response: Response;
      try {
        response = await fetch(current, {
          method: "GET",
          redirect: "manual",
          signal: controller.signal,
          cache: "no-store",
          headers: {
            "User-Agent": USER_AGENT,
            Accept: "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.5",
            "Accept-Language": "en-US,en;q=0.9",
          },
        });
      } catch (err) {
        if (controller.signal.aborted) throw timeoutError();
        void err;
        throw new AppError(502, "Could not connect to that site. It may be down or blocking requests.");
      }

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        await response.body?.cancel().catch(() => {});
        if (!location) throw new AppError(502, "The site sent a redirect without a destination.");
        if (hop >= MAX_REDIRECTS) {
          throw new AppError(502, `Too many redirects (more than ${MAX_REDIRECTS}).`);
        }
        const next = new URL(location, current);
        if (next.protocol !== "http:" && next.protocol !== "https:") {
          throw new AppError(400, "The site redirected to an unsupported URL scheme.");
        }
        current = next;
        continue;
      }

      if (response.status !== 200) {
        await response.body?.cancel().catch(() => {});
        if (response.status === 401 || response.status === 403 || response.status === 429) {
          throw new AppError(
            502,
            `The site blocked the request (HTTP ${response.status}). Some sites refuse automated access.`,
          );
        }
        throw new AppError(502, `The site responded with HTTP ${response.status}.`);
      }

      const contentType = response.headers.get("content-type");
      if (classifyContentTypeHeader(contentType) === "unsupported") {
        await response.body?.cancel().catch(() => {});
        throw unsupportedTypeError(contentType);
      }

      let body: { text: string; truncated: boolean };
      try {
        body = await readLimited(response, MAX_RESPONSE_BYTES);
      } catch {
        if (controller.signal.aborted) throw timeoutError();
        throw new AppError(502, "The connection dropped while reading the page.");
      }

      if (!body.text.trim()) throw new AppError(502, "The page returned an empty response.");

      return {
        finalUrl: current.toString(),
        contentType,
        body: body.text,
        bytesTruncated: body.truncated,
      };
    }
  } finally {
    clearTimeout(timer);
  }
}

function timeoutError(): AppError {
  return new AppError(504, `The site took too long to respond (over ${FETCH_TIMEOUT_MS / 1000} seconds).`);
}

export function unsupportedTypeError(contentType: string | null): AppError {
  const mime = (contentType ?? "unknown").split(";")[0].trim() || "unknown";
  return new AppError(
    415,
    `Unsupported content type (${mime}). Only HTML pages and JSON APIs can be summarised.`,
  );
}
