/** The shop's address. Search is #377 and Copilot a later issue: neither is shown before it works. */
export function TopBar({ storeHost }: { storeHost: string }) {
  if (!/^[a-z0-9.-]+$/.test(storeHost) || storeHost.includes("..")) return null;
  return (
    <div className="flex justify-end">
      <a
        href={`https://${storeHost}`}
        rel="noreferrer"
        className="inline-flex min-h-11 items-center rounded-full bg-surface-card px-4 py-2 text-body-sm font-semibold text-fg-primary shadow-card focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
      >
        {storeHost}
      </a>
    </div>
  );
}
