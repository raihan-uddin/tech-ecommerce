import { packageOf } from "./builder/cart-line";

/**
 * Locks asked for with a Security package and missing from the order (issue 609): not enough in
 * stock when it was ordered. Written on every line of the package, so each package counts once.
 * Read from metadata, so only entries that make sense count.
 */
export function missingLocks(
  items: { metadata?: Record<string, unknown> | null }[] | null | undefined,
): { title: string; quantity: number }[] {
  const packages = new Map<string, { title: string; quantity: number }[]>();
  for (const item of items ?? []) {
    const pkg = packageOf(item);
    const requested: unknown = pkg?.requested;
    if (pkg && Array.isArray(requested)) packages.set(pkg.id, requested.filter(isLock));
  }
  return [...packages.values()].flat();
}

function isLock(v: unknown): v is { title: string; quantity: number } {
  const { title, quantity } = (v ?? {}) as { title?: unknown; quantity?: unknown };
  return (
    typeof title === "string" &&
    !!title.trim() &&
    Number.isInteger(quantity) &&
    Number(quantity) > 0
  );
}
