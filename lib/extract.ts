import * as cheerio from "cheerio";

export const MIN_TEXT_LENGTH = 200;

const REMOVE_SELECTORS = [
  "script",
  "style",
  "noscript",
  "nav",
  "footer",
  "header",
  "aside",
  "svg",
  "iframe",
  "form",
  "template",
  "[hidden]",
  "[aria-hidden='true']",
].join(",");

export interface ExtractedPage {
  title: string;
  text: string;
}

export function collapseWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/** Extracts the page title and main readable text from an HTML string. */
export function extractMainText(html: string): ExtractedPage {
  const $ = cheerio.load(html);

  const title =
    collapseWhitespace($("title").first().text()) ||
    collapseWhitespace($("meta[property='og:title']").attr("content") ?? "") ||
    collapseWhitespace($("h1").first().text());

  $(REMOVE_SELECTORS).remove();

  // Put a space between block elements so words from adjacent tags do not merge.
  $("p, div, li, h1, h2, h3, h4, h5, h6, br, td, th, section, article").each((_, el) => {
    $(el).append(" ");
  });

  const candidates = ["article", "main", "[role='main']"];
  let text = "";
  for (const selector of candidates) {
    const found = $(selector);
    if (found.length > 0) {
      text = collapseWhitespace(found.map((_, el) => $(el).text()).get().join(" "));
      if (text.length >= MIN_TEXT_LENGTH) break;
    }
  }
  if (text.length < MIN_TEXT_LENGTH) {
    text = collapseWhitespace($("body").text() || $.root().text());
  }

  return { title, text };
}

/** Cuts text to maxChars, on a word boundary when possible. */
export function truncateText(text: string, maxChars: number): { text: string; truncated: boolean } {
  if (text.length <= maxChars) return { text, truncated: false };
  const slice = text.slice(0, maxChars);
  const lastSpace = slice.lastIndexOf(" ");
  return {
    text: lastSpace > maxChars * 0.8 ? slice.slice(0, lastSpace) : slice,
    truncated: true,
  };
}
