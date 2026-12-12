import { AppError } from "./errors";

export const MAX_JSON_CHARS = 15_000;

export interface PreparedJson {
  pretty: string;
  truncated: boolean;
}

/** Parses an API response body, pretty-prints it and truncates it for the model. */
export function prepareJson(body: string, maxChars: number = MAX_JSON_CHARS): PreparedJson {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new AppError(400, "The URL returned JSON that could not be parsed.");
  }
  const pretty = JSON.stringify(parsed, null, 2);
  if (pretty.length <= maxChars) return { pretty, truncated: false };
  return { pretty: pretty.slice(0, maxChars), truncated: true };
}
