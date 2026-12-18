"use client";

import { useState } from "react";

/** Copies the article URL. The button stays a button, so it works from the keyboard. */
export function CopyLink({ url, label, copied }: { url: string; label: string; copied: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="rounded-full border border-line-default bg-surface-card px-3 py-1 text-caption text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
      onClick={() => {
        void navigator.clipboard.writeText(url).then(() => setDone(true));
      }}
    >
      {done ? copied : label}
    </button>
  );
}
