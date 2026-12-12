"use client";

import { useState, type FormEvent } from "react";
import { checkUrl } from "@/lib/validation";

interface SummaryResult {
  source: "html" | "api" | "hidden-api";
  title: string;
  url: string;
  summary: string;
  keyPoints: string[];
  truncated: boolean;
  /** Hidden API mode only. */
  apiUrl?: string;
  capturedCount?: number;
  robots?: "allowed" | "not found";
}

type Mode = "standard" | "hidden-api";

const SOURCE_LABELS: Record<SummaryResult["source"], string> = {
  html: "Web page",
  api: "JSON API",
  "hidden-api": "Hidden API",
};

const EXAMPLES = [
  { label: "Web page", url: "https://en.wikipedia.org/wiki/Web_scraping" },
  { label: "JSON API", url: "https://jsonplaceholder.typicode.com/users" },
];

export default function Summarizer({ hiddenApiEnabled }: { hiddenApiEnabled: boolean }) {
  const [url, setUrl] = useState("");
  const [mode, setMode] = useState<Mode>("standard");
  const hiddenMode = hiddenApiEnabled && mode === "hidden-api";
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<SummaryResult | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading) return;

    const problem = checkUrl(url);
    if (problem) {
      setError(problem);
      setResult(null);
      return;
    }

    setLoading(true);
    setError(null);
    setResult(null);
    try {
      const response = await fetch("/api/summarize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(hiddenMode ? { url: url.trim(), mode: "hidden-api" } : { url: url.trim() }),
      });
      const data = (await response.json().catch(() => null)) as
        | (SummaryResult & { error?: string })
        | null;
      if (!response.ok || !data || data.error) {
        setError(data?.error ?? `Something went wrong (HTTP ${response.status}). Please try again.`);
        return;
      }
      setResult(data);
    } catch {
      setError("Network error. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col px-4 py-12 sm:py-20">
      <header className="mb-8 text-center">
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">AI Content Summarizer</h1>
        <p className="mt-3 text-base text-zinc-600 dark:text-zinc-400">
          Paste a link to a web page or a JSON API. Get a short summary and the key points.
        </p>
      </header>

      <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="flex-1">
          <label htmlFor="url" className="mb-1.5 block text-sm font-medium">
            Page or API URL
          </label>
          <input
            id="url"
            name="url"
            type="url"
            inputMode="url"
            autoComplete="url"
            placeholder="https://example.com/article"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "form-error" : undefined}
            maxLength={2048}
            className="w-full rounded-lg border border-zinc-300 bg-white px-4 py-3 text-base text-zinc-900 shadow-sm placeholder:text-zinc-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/40 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
          />
        </div>
        <button
          type="submit"
          disabled={loading}
          className="inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 px-6 py-3 text-base font-semibold text-white shadow-sm transition hover:bg-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-70 dark:focus-visible:ring-offset-zinc-950"
        >
          {loading && (
            <span
              aria-hidden="true"
              className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white"
            />
          )}
          {loading ? "Loading..." : "Summarize"}
        </button>
      </form>

      {hiddenApiEnabled && (
        <fieldset className="mt-4">
          <legend className="mb-1.5 text-sm font-medium">Mode</legend>
          <div className="inline-flex rounded-lg border border-zinc-300 p-1 dark:border-zinc-700">
            {(
              [
                ["standard", "Standard"],
                ["hidden-api", "Hidden API (slower)"],
              ] as const
            ).map(([value, label]) => (
              <label
                key={value}
                className={`cursor-pointer rounded-md px-3 py-1.5 text-sm font-medium focus-within:ring-2 focus-within:ring-blue-600 ${
                  mode === value
                    ? "bg-blue-600 text-white"
                    : "text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
                }`}
              >
                <input
                  type="radio"
                  name="mode"
                  value={value}
                  checked={mode === value}
                  onChange={() => setMode(value)}
                  disabled={loading}
                  className="sr-only"
                />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
      )}

      <p className="mt-3 text-sm text-zinc-500 dark:text-zinc-400">
        Try:{" "}
        {EXAMPLES.map((ex, i) => (
          <span key={ex.url}>
            {i > 0 && " or "}
            <button
              type="button"
              onClick={() => setUrl(ex.url)}
              className="rounded text-blue-700 underline underline-offset-2 hover:text-blue-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 dark:text-blue-400"
            >
              {ex.label}
            </button>
          </span>
        ))}
      </p>

      <div aria-live="polite" className="mt-8">
        {error && (
          <div
            id="form-error"
            role="alert"
            className="rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-red-800 dark:border-red-900 dark:bg-red-950/50 dark:text-red-200"
          >
            {error}
          </div>
        )}

        {loading && (
          <p className="text-center text-zinc-500 dark:text-zinc-400">
            {hiddenMode
              ? "Opening page in browser..."
              : "Fetching the page and asking the AI. This can take a few seconds."}
          </p>
        )}

        {result && (
          <article className="rounded-xl border border-zinc-200 bg-white p-6 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
            <p className="mb-3 inline-block rounded-full bg-blue-50 px-3 py-1 text-xs font-medium text-blue-800 dark:bg-blue-950 dark:text-blue-200">
              Summarised from: {SOURCE_LABELS[result.source]}
            </p>
            <h2 className="text-xl font-semibold">{result.title || "Untitled"}</h2>
            <a
              href={result.url}
              target="_blank"
              rel="noopener noreferrer nofollow"
              className="mt-1 block break-all text-sm text-blue-700 underline underline-offset-2 hover:text-blue-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 dark:text-blue-400"
            >
              {result.url}
            </a>

            {result.source === "hidden-api" && result.apiUrl && (
              <dl className="mt-3 rounded-lg bg-zinc-50 px-3 py-2 text-sm dark:bg-zinc-950">
                <dt className="font-medium text-zinc-600 dark:text-zinc-400">Endpoint used</dt>
                <dd data-testid="api-url" className="break-all font-mono text-xs">
                  {result.apiUrl}
                </dd>
                <dd className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                  {result.capturedCount} JSON call{result.capturedCount === 1 ? "" : "s"} captured. robots.txt:{" "}
                  {result.robots}.
                </dd>
              </dl>
            )}

            {result.summary && <p className="mt-4 leading-relaxed">{result.summary}</p>}

            {result.keyPoints.length > 0 && (
              <>
                <h3 className="mt-5 text-sm font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
                  Key points
                </h3>
                <ul className="mt-2 list-disc space-y-1.5 pl-5">
                  {result.keyPoints.map((point, i) => (
                    <li key={i}>{point}</li>
                  ))}
                </ul>
              </>
            )}

            {result.truncated && (
              <p className="mt-4 text-xs text-zinc-500 dark:text-zinc-400">
                Note: the content was long, so only the first part was summarised.
              </p>
            )}
          </article>
        )}
      </div>
    </main>
  );
}
