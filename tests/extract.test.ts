import { describe, expect, it } from "vitest";
import { extractMainText, truncateText } from "@/lib/extract";

const ARTICLE = "Solar panels convert sunlight into electricity using photovoltaic cells. ".repeat(5);

const SAMPLE_HTML = `<!DOCTYPE html>
<html>
<head>
  <title>  Solar Power
     Explained </title>
  <style>body { color: red; }</style>
  <script>window.secret = "SCRIPT_TEXT";</script>
</head>
<body>
  <header>SITE_HEADER</header>
  <nav><a href="/">NAV_LINK</a></nav>
  <aside>SIDEBAR_AD</aside>
  <main>
    <article>
      <h1>How solar works</h1>
      <p>${ARTICLE}</p>
      <p>Second    paragraph
         with   messy     whitespace.</p>
      <svg><text>SVG_TEXT</text></svg>
      <iframe src="https://ads.example">IFRAME_TEXT</iframe>
      <form><label>FORM_TEXT</label><input></form>
      <noscript>NOSCRIPT_TEXT</noscript>
    </article>
  </main>
  <footer>FOOTER_TEXT</footer>
</body>
</html>`;

describe("extractMainText", () => {
  const result = extractMainText(SAMPLE_HTML);

  it("gets and cleans the title", () => {
    expect(result.title).toBe("Solar Power Explained");
  });

  it("keeps the main article text", () => {
    expect(result.text).toContain("How solar works");
    expect(result.text).toContain("photovoltaic cells");
    expect(result.text).toContain("Second paragraph with messy whitespace.");
  });

  it("removes boilerplate and non-content elements", () => {
    for (const junk of [
      "SCRIPT_TEXT",
      "color: red",
      "SITE_HEADER",
      "NAV_LINK",
      "SIDEBAR_AD",
      "SVG_TEXT",
      "IFRAME_TEXT",
      "FORM_TEXT",
      "NOSCRIPT_TEXT",
      "FOOTER_TEXT",
    ]) {
      expect(result.text).not.toContain(junk);
    }
  });

  it("collapses whitespace", () => {
    expect(result.text).not.toMatch(/\s{2,}/);
    expect(result.text).toBe(result.text.trim());
  });

  it("falls back to body when there is no article or main", () => {
    const html = `<html><head><title>Plain</title></head><body><div>${ARTICLE}</div><footer>FOOT</footer></body></html>`;
    const plain = extractMainText(html);
    expect(plain.text).toContain("photovoltaic");
    expect(plain.text).not.toContain("FOOT");
  });

  it("returns little text for a JS-only shell page", () => {
    const shell = `<html><head><title>App</title></head><body><div id="root"></div><script src="/app.js"></script></body></html>`;
    expect(extractMainText(shell).text.length).toBeLessThan(200);
  });
});

describe("truncateText", () => {
  it("leaves short text alone", () => {
    expect(truncateText("hello world", 100)).toEqual({ text: "hello world", truncated: false });
  });

  it("cuts long text and flags it", () => {
    const out = truncateText("word ".repeat(100), 50);
    expect(out.truncated).toBe(true);
    expect(out.text.length).toBeLessThanOrEqual(50);
  });
});
