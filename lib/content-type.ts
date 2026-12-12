export type ContentKind = "html" | "json" | "unsupported";

/** Classification from the Content-Type header alone. "maybe" means: sniff the body. */
export type HeaderKind = ContentKind | "maybe";

function mimeOf(contentType: string | null | undefined): string {
  return (contentType ?? "").split(";")[0].trim().toLowerCase();
}

export function classifyContentTypeHeader(contentType: string | null | undefined): HeaderKind {
  const mime = mimeOf(contentType);
  if (mime === "text/html" || mime === "application/xhtml+xml") return "html";
  if (mime === "application/json" || mime.endsWith("+json")) return "json";
  // Some APIs label JSON as text/plain or send no type at all: decide from the body.
  if (mime === "" || mime === "text/plain") return "maybe";
  return "unsupported";
}

function looksLikeJson(body: string): boolean {
  const trimmed = body.trim();
  if (!trimmed || !/^[[{]/.test(trimmed)) return false;
  try {
    JSON.parse(trimmed);
    return true;
  } catch {
    return false;
  }
}

/** Final decision using the header and, when the header is inconclusive, the body. */
export function detectContentKind(
  contentType: string | null | undefined,
  body: string,
): ContentKind {
  const fromHeader = classifyContentTypeHeader(contentType);
  if (fromHeader !== "maybe") return fromHeader;
  return looksLikeJson(body) ? "json" : "unsupported";
}
