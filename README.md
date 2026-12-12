# AI Content Summarizer

Paste a link to any web page or JSON API and get a short AI summary plus the key points. The app fetches the URL on the server, extracts the main content, and asks a Groq-hosted LLM to summarise it.

**Live demo:** https://ai-content-summarizer-app.vercel.app (the old URL https://ai-web-summarizer-sooty.vercel.app also still works)

**Repository:** https://github.com/MyShahid/ai-content-summarizer

## Screenshots

Web page mode (https://en.wikipedia.org/wiki/Web_scraping):

![HTML mode result](docs/screenshots/html-mode.png)

JSON API mode (https://jsonplaceholder.typicode.com/users):

![JSON mode result](docs/screenshots/json-mode.png)

## Tech stack

- [Next.js](https://nextjs.org) 16 (App Router) with TypeScript in strict mode
- Tailwind CSS 4
- [cheerio](https://cheerio.js.org) for HTML parsing, native `fetch` for HTTP
- [Groq API](https://console.groq.com) for the LLM (default model `openai/gpt-oss-20b`)
- [zod](https://zod.dev) for request validation
- [Vitest](https://vitest.dev) for unit tests

## Features

- Single clean, responsive page: URL input, Summarize button, result card
- Client-side URL check before anything is sent
- Loading state: the button is disabled and shows "Loading..." with a spinner
- Result card with the page title, source URL, a short summary paragraph and 3 to 5 key points
- Auto-detects HTML pages vs JSON APIs and labels the result ("Summarised from: Web page" or "Summarised from: JSON API")
- Clear error messages for invalid URLs, blocked sites, timeouts, unsupported content and AI failures
- Accessible: labelled input, visible focus states, Enter submits, errors announced to screen readers

## API scraping mode

The app auto-detects whether a URL returns an HTML page or JSON data. JSON responses (by `Content-Type`, or a body that parses as JSON) are pretty-printed, truncated to about 15,000 characters if needed, and summarised with a prompt that explains what the data is and its key fields and notable values in 5 to 7 bullet points. The API response includes `"source": "html"` or `"source": "api"`.

Try these URLs, which need no API key:

- https://jsonplaceholder.typicode.com/users
- https://api.github.com/repos/vercel/next.js

## Security measures

- **Validation:** zod schema; only `http` and `https`; max URL length 2048; URLs with embedded credentials are rejected.
- **SSRF protection:** the hostname is resolved with DNS and the request is refused if any resolved address is loopback, private, link-local, cloud metadata or otherwise non-public (`127.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16`, `0.0.0.0/8`, `100.64.0.0/10`, multicast and reserved ranges, `::`, `::1`, `fc00::/7`, `fe80::/10`, and IPv4-mapped IPv6 forms of all of these). `localhost` and `*.localhost` are blocked by name.
- **Redirects:** followed manually, at most 3, and every redirect target goes through the same SSRF check.
- **Limits:** 10 second fetch timeout (AbortController), response body capped at 2 MB (reading stops after that), page text truncated before it is sent to the model, 30 second timeout on the AI call.
- **Content types:** only `text/html` and `application/json` (plus `text/plain` bodies that are valid JSON). Anything else gets a friendly "unsupported content type" error.
- **Rate limiting:** 10 requests per minute per IP, returns HTTP 429.
- **Error handling:** every error is returned as `{ "error": "..." }` with a proper status code. Stack traces and the API key are never sent to the client.
- **Secrets:** `GROQ_API_KEY` is read only on the server (no `NEXT_PUBLIC_` prefix) and is never committed.
- **Prompt injection:** the prompts tell the model to treat page content as untrusted data.
- **Security headers** (set in `next.config.ts`): `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY`, `Permissions-Policy`.

## Project structure

```
app/
  page.tsx                  Frontend (client component)
  layout.tsx                Root layout and metadata
  globals.css               Tailwind entry
  api/summarize/route.ts    POST /api/summarize (Node.js runtime)
lib/
  validation.ts             URL rules + zod schema (shared by client and server)
  ssrf.ts                   IP blocklist and DNS-based host check
  fetch-page.ts             Safe fetch: manual redirects, timeout, 2 MB cap
  content-type.ts           HTML / JSON / unsupported detection
  extract.ts                Main-text extraction with cheerio
  json-mode.ts              JSON parsing, pretty-printing, truncation
  ai.ts                     Groq call, prompts, safe response parsing
  rate-limit.ts             In-memory per-IP rate limiter
  errors.ts                 AppError (user-safe errors)
tests/                      Vitest unit tests
e2e/                        Playwright browser tests
docs/screenshots/           Screenshots used in this README
```

## API

`POST /api/summarize` with body `{ "url": "https://..." }`

Success (200):

```json
{
  "source": "html",
  "title": "Web scraping - Wikipedia",
  "url": "https://en.wikipedia.org/wiki/Web_scraping",
  "summary": "...",
  "keyPoints": ["...", "..."],
  "truncated": true
}
```

Errors: `{ "error": "message" }` with status 400 (invalid or blocked URL, invalid JSON), 415 (unsupported content type), 422 (not enough text), 429 (rate limit), 502 (target site or AI error), 503 (AI busy), 504 (timeout) or 500.

## Run locally

1. Clone and install:

   ```bash
   git clone https://github.com/MyShahid/ai-content-summarizer.git
   cd ai-content-summarizer
   npm install
   ```

2. Create a file named `.env.local` in the project ROOT (next to `package.json`). You can copy `.env.example`:

   ```
   GROQ_API_KEY=your_groq_api_key_here
   # optional
   GROQ_MODEL=openai/gpt-oss-20b
   ```

   On Windows, make sure the file is not saved as `.env.local.txt`.

3. Start the dev server and open http://localhost:3000

   ```bash
   npm run dev
   ```

## Run tests

```bash
npm run test    # unit tests (Vitest), no real Groq calls
npm run lint    # ESLint
npm run build   # production build
```

## Browser tests (Playwright)

End-to-end tests in `e2e/` drive a real Chromium browser against the running app. They cover:

- Page loads with the heading, URL input and Summarize button
- Client-side validation: an invalid URL shows an error and sends no API request
- HTML mode: a Wikipedia page shows "Loading..." with a disabled button, then a summary card labelled "Summarised from: Web page" with at least 3 key points
- JSON mode: a JSON API URL shows "Summarised from: JSON API" with key points
- Blocked URL: `http://127.0.0.1` shows the blocked error and no summary card
- Pressing Enter submits the form

The HTML and JSON tests make real Groq calls (2 per run) and save the screenshots in `docs/screenshots/`. Tests run one at a time to stay under the app's rate limit.

First install the browser once:

```bash
npx playwright install chromium
```

Run locally (starts `npm run dev` automatically; needs `.env.local` with your Groq key):

```bash
npm run test:e2e
```

Run against the live site by setting `E2E_BASE_URL` (no local server is started):

```bash
# macOS / Linux / Git Bash
E2E_BASE_URL=https://ai-content-summarizer-app.vercel.app npm run test:e2e
```

```powershell
# Windows PowerShell
$env:E2E_BASE_URL="https://ai-content-summarizer-app.vercel.app"; npm run test:e2e; Remove-Item Env:E2E_BASE_URL
```

Failure screenshots and traces go to `test-results/`, and the HTML report to `playwright-report/` (open it with `npx playwright show-report`).

## Get a free Groq API key

1. Sign up at https://console.groq.com
2. Open **API Keys** (https://console.groq.com/keys) and click **Create API Key**
3. Copy the key into `.env.local` as `GROQ_API_KEY`

The free tier has per-minute and per-day limits. If you hit them the app shows "The AI service is busy".

To change models, set `GROQ_MODEL` to any production chat model listed at https://console.groq.com/docs/models.

## Deploy to Vercel

1. Install and log in: `npm i -g vercel` then `vercel login`
2. From the project folder: `vercel link`
3. Add the env vars for Production:

   ```bash
   vercel env add GROQ_API_KEY production
   vercel env add GROQ_MODEL production
   ```

4. Deploy: `vercel --prod`

Or import the GitHub repo in the Vercel dashboard and add the same env vars under Settings > Environment Variables.

## Known limits

- **JavaScript-heavy sites:** the app reads the HTML the server returns and does not run JavaScript. Single-page apps that render content in the browser return little text and get a "not enough readable text" error.
- **Blocked sites:** some sites refuse automated requests (HTTP 403 or 429) or need a login.
- **In-memory rate limit:** the limiter lives in the memory of each server instance. On serverless hosts like Vercel each instance has its own counter and it resets when an instance is recycled, so it is a basic abuse guard, not a strict global limit. Use a shared store (for example Redis) for a strict limit.
- **DNS rebinding:** the hostname is checked before fetching, but `fetch` resolves it again when it connects. A malicious DNS server could in theory return a different address the second time. Fully closing this needs a custom connection-level DNS lookup.
- **Long content:** pages are truncated before summarising, so very long pages are summarised from their first part only. Large JSON is cut to about 15,000 characters.
- **AI accuracy:** summaries come from an LLM and can contain mistakes.
