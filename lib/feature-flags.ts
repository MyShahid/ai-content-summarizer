/**
 * Hidden API mode is local-only. It is on only when HIDDEN_API_ENABLED is exactly "true".
 * It is never set on Vercel, so production shows no toggle and the API returns 404 for the mode.
 */
export function isHiddenApiEnabled(): boolean {
  return process.env.HIDDEN_API_ENABLED === "true";
}
