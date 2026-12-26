/** Server-only policy. Missing or misspelled mode must never enable authority. */
export function localOperatorEnabled(): boolean {
  return process.env.RUBIK_SITE_MODE === "local";
}
