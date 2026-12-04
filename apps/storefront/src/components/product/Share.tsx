"use client";

import { IconShare } from "@technova/ui/icons";
import { useId, useState } from "react";

export interface ShareLabels {
  share: string;
  whatsapp: string;
  facebook: string;
  copy: string;
  copied: string;
}

const item =
  "tap-target block w-full rounded-xs px-3 py-2 text-left text-body text-fg-primary hover:bg-surface-page focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring";

/**
 * Share link of the product page (T-03 198:3461): a disclosure with WhatsApp, Facebook and
 * "Copy link". `url` is the page's canonical URL, built on the server.
 */
export function Share({ url, title, labels }: { url: string; title: string; labels: ShareLabels }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const text = encodeURIComponent(`${title} ${url}`);
  return (
    <div
      className="relative w-fit"
      onKeyDown={(e) => {
        if (e.key === "Escape") setOpen(false);
      }}
      // Close when focus leaves the control (a click elsewhere, or tabbing on).
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => {
          setOpen((o) => !o);
          setCopied(false);
        }}
        className="tap-target inline-flex items-center gap-1.5 rounded-xs text-body font-medium text-fg-secondary hover:text-brand-primary-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
      >
        <IconShare size={16} />
        {labels.share}
      </button>
      <ul
        id={id}
        hidden={!open}
        className="absolute bottom-full left-0 z-20 mb-2 w-max min-w-44 rounded-card border border-line-default bg-surface-card p-1 shadow-dropdown"
      >
        <li>
          <a
            href={`https://wa.me/?text=${text}`}
            target="_blank"
            rel="noopener noreferrer"
            className={item}
          >
            {labels.whatsapp}
          </a>
        </li>
        <li>
          <a
            href={`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}`}
            target="_blank"
            rel="noopener noreferrer"
            className={item}
          >
            {labels.facebook}
          </a>
        </li>
        <li>
          <button
            type="button"
            className={item}
            onClick={() => {
              void navigator.clipboard.writeText(url).then(() => setCopied(true));
            }}
          >
            {copied ? labels.copied : labels.copy}
          </button>
        </li>
      </ul>
      <span role="status" className="sr-only">
        {copied ? labels.copied : null}
      </span>
    </div>
  );
}
