"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

/**
 * The "All" category select in the header search (45:16768). A plain select in the GET form, so
 * it works without JS; with JS, "All" sends no `category` at all and the URL stays /search?q=….
 * On the search page it shows the category the results are limited to (`?category=`); the header
 * is rendered once for every page, so the select reads the address after it loads. Its width is
 * fixed and a long name is cut with an ellipsis, so the title carries the whole name.
 */
export function SearchCategory({
  label,
  className,
  children,
}: {
  label: string;
  className: string;
  /** The options, rendered on the server. */
  children: ReactNode;
}) {
  const [hydrated, setHydrated] = useState(false);
  const [value, setValue] = useState("");
  const [title, setTitle] = useState<string>();
  const ref = useRef<HTMLSelectElement>(null);
  // The picked option's name, once the select shows it.
  useEffect(() => {
    setTitle(ref.current?.selectedOptions[0]?.text);
  }, [value]);
  useEffect(() => {
    setHydrated(true);
    // A category picked before the page finished loading wins: the DOM already holds it, and
    // keeping the initial "" would reset it and drop `category` from the search (review of #980).
    const early = ref.current?.value;
    if (early) {
      setValue(early);
      return;
    }
    if (!/\/search\/?$/.test(window.location.pathname)) return;
    const picked = new URLSearchParams(window.location.search).get("category");
    // Only a category the select offers; anything else means All, as on the server.
    if (picked && [...(ref.current?.options ?? [])].some((o) => o.value === picked)) {
      setValue(picked);
    }
  }, []);
  return (
    <select
      ref={ref}
      name={hydrated && !value ? undefined : "category"}
      aria-label={label}
      title={title}
      value={value}
      onChange={(e) => setValue(e.target.value)}
      className={className}
    >
      {children}
    </select>
  );
}
