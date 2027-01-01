import { SHELL } from "../lib/messages.ts";

/**
 * The shop pill (149:2492): the shop's address; opens the shop. Figma adds "· Live" and a green
 * dot: they come back once a real status source exists (review of #2374).
 */
export function ShopStatus({ host }: { host: string }) {
  if (!/^[a-z0-9.-]+$/.test(host) || host.includes("..")) return null;
  return (
    <a
      href={`https://${host}`}
      rel="noreferrer"
      title={SHELL.shop.open}
      className="hidden min-h-11 shrink-0 items-center gap-2 rounded-full bg-surface-card px-3.5 py-2.5 text-body-sm font-semibold text-fg-primary shadow-float transition-shadow hover:shadow-dropdown hover:ring-1 hover:ring-line-default focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring md:inline-flex"
    >
      {host}
    </a>
  );
}
