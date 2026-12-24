/**
 * Locks asked for with a Security package and missing from the order (issue 609): not enough in
 * stock when it was ordered. Written on every line of the package, so each package counts once.
 */
export function missingLocks(
  items: { metadata?: Record<string, unknown> | null }[] | null | undefined,
): { title: string; quantity: number }[] {
  const packages = new Map<unknown, { title: string; quantity: number }[]>();
  for (const { metadata } of items ?? []) {
    const pkg = metadata?.package as { id?: unknown; requested?: unknown } | null | undefined;
    if (!pkg?.id || !Array.isArray(pkg.requested)) continue;
    packages.set(pkg.id, pkg.requested as { title: string; quantity: number }[]);
  }
  return [...packages.values()].flat();
}
