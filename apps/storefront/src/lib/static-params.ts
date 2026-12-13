/**
 * The locales prerendered by `next build` (issue 1098).
 *
 * Release images are built without a backend (no publishable key). Prerendering then takes the
 * "backend down" path, whose `connection()` marks every page dynamic for the life of the image:
 * each visit rendered the whole page again (6–7 s on the first live shop, with a blank screen until then).
 * With no params at build, pages render on their first request at runtime, with the backend, and
 * are cached (ISR, revalidated by tag and the 10-minute safety net) from then on.
 */
export function prerenderLocales(
  locales: readonly string[],
  publishableKey: string | undefined,
): { locale: string }[] {
  return publishableKey ? locales.map((locale) => ({ locale })) : [];
}
