"use client";

import { IconShare } from "@technova/ui/icons";
import { useEffect, useId, useRef, useState } from "react";

export interface ShareLabels {
  share: string;
  whatsapp: string;
  facebook: string;
  copy: string;
  copied: string;
  /** Shown with the link in a field when the browser will not copy it ("Copy this link"). */
  copyManually: string;
  /** Screen-reader hint on the links that leave the shop ("opens in a new tab"). */
  newTab: string;
  /** Accessible name of that field ("Product link"). */
  link: string;
}

const item =
  "tap-target block w-full rounded-xs px-3 py-2 text-left text-body text-fg-primary hover:bg-surface-page focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring";

/**
 * Share link of the product page (T-03 198:3461): a disclosure with WhatsApp, Facebook and
 * "Copy link". `url` is the page's canonical URL, built on the server. When the browser cannot
 * copy (no clipboard API, or permission refused) the link is shown selected in a field instead.
 */
export function Share({ url, title, labels }: { url: string; title: string; labels: ShareLabels }) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [copy, setCopy] = useState<"idle" | "copied" | "manual">("idle");
  const text = encodeURIComponent(`${title} ${url}`);
  const copyLink = async () => {
    try {
      // No clipboard API on older browsers and plain http; the write is refused without permission.
      if (!navigator.clipboard?.writeText) throw new Error("no clipboard");
      await navigator.clipboard.writeText(url);
      setCopy("copied");
    } catch {
      setCopy("manual");
    }
  };
  // A tap or click outside closes the menu. (Safari does not focus a clicked button, so the
  // blur handler alone would leave it open.)
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  return (
    <div
      ref={root}
      className="relative w-fit"
      onKeyDown={(e) => {
        if (e.key !== "Escape" || !open) return;
        setOpen(false);
        // Focus was on an item that is now hidden: give it back to the button.
        trigger.current?.focus();
      }}
      // Close when focus leaves the control (a click elsewhere, or tabbing on).
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
    >
      <button
        ref={trigger}
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => {
          setOpen((o) => !o);
          setCopy("idle");
        }}
        className="tap-target inline-flex items-center gap-1.5 rounded-xs text-body font-medium text-fg-secondary hover:text-brand-primary-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
      >
        <IconShare size={16} />
        {labels.share}
      </button>
      <div
        id={id}
        hidden={!open}
        className="absolute bottom-full left-0 z-20 mb-2 w-max min-w-44 rounded-card border border-line-default bg-surface-card p-1 shadow-dropdown"
      >
        <ul>
          <li>
            <a
              href={`https://wa.me/?text=${text}`}
              target="_blank"
              rel="noopener noreferrer"
              className={item}
            >
              {labels.whatsapp}
              <span className="sr-only"> ({labels.newTab})</span>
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
              <span className="sr-only"> ({labels.newTab})</span>
            </a>
          </li>
          <li>
            <button type="button" className={item} onClick={() => void copyLink()}>
              {labels.copy}
            </button>
          </li>
        </ul>
        {copy === "manual" ? (
          <input
            readOnly
            value={url}
            aria-label={labels.link}
            // Selected as it appears, so one "copy" keystroke or long-press takes the whole link.
            ref={(el) => {
              el?.focus();
              el?.select();
            }}
            onFocus={(e) => e.currentTarget.select()}
            className="mx-2 mt-1 block w-60 rounded-input border border-line-strong bg-surface-card px-2 py-2.5 text-body text-fg-primary focus-visible:outline-2 focus-visible:outline-focus-ring"
          />
        ) : null}
        {/* Always in the page, so screen readers announce the text when it arrives. */}
        <p
          role="status"
          className={copy === "idle" ? "sr-only" : "px-3 py-1 text-caption text-fg-secondary"}
        >
          {copy === "copied" ? labels.copied : copy === "manual" ? labels.copyManually : null}
        </p>
      </div>
    </div>
  );
}
