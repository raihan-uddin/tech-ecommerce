import { IconChevronDown, IconSearch, IconStar } from "@technova/ui/icons";

/** Search, the store link, and the Copilot button. The command palette is a later issue. */
export function TopBar({ storeHost }: { storeHost: string }) {
  const store = /^[a-z0-9.-]+$/.test(storeHost) && !storeHost.includes("..") ? storeHost : "";
  return (
    <div className="flex flex-wrap items-center gap-3">
      <button
        type="button"
        aria-label="Search"
        className="flex min-w-0 flex-1 items-center gap-2 rounded-full bg-surface-card px-4 py-3 text-left text-body-sm text-fg-muted shadow-card focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
      >
        <IconSearch size={18} />
        <span className="min-w-0 flex-1 truncate">
          Ask or jump anywhere — orders to pack, create a sale, products missing Bangla
        </span>
        <kbd className="shrink-0 rounded-md bg-surface-page px-2 py-0.5 text-caption font-bold text-fg-secondary">
          ⌘K
        </kbd>
      </button>
      {store ? (
        <a
          href={`https://${store}`}
          rel="noreferrer"
          className="inline-flex items-center gap-2 rounded-full bg-surface-card px-3 py-2 text-body-sm font-semibold text-fg-primary shadow-card focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
        >
          <span className="size-2 rounded-full bg-status-success" aria-hidden />
          <span>
            {store} · Live <IconChevronDown size={14} className="inline" />
          </span>
        </a>
      ) : null}
      <button
        type="button"
        className="inline-flex items-center gap-1 rounded-full bg-brand-primary px-3 py-2 text-body-sm font-bold text-brand-on-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
      >
        <IconStar size={14} />
        Copilot
      </button>
    </div>
  );
}
