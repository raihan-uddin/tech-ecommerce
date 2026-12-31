/** A rail destination whose screen is not built yet. The link is real; the page does not invent data. */
export function ModulePage({ title }: { title: string }) {
  return (
    <main className="flex flex-col gap-2">
      <h1 className="text-h2 text-fg-primary">{title}</h1>
      <p className="text-body text-fg-muted">This screen is not in this app yet.</p>
    </main>
  );
}
