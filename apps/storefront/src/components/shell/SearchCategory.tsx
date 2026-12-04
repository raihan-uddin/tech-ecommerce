"use client";

import { useEffect, useState, type ReactNode } from "react";

/**
 * The "All" category select in the header search (45:16768). A plain select in the GET form, so
 * it works without JS; with JS, "All" sends no `category` at all and the URL stays /search?q=….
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
  useEffect(() => setHydrated(true), []);
  return (
    <select
      name={hydrated && !value ? undefined : "category"}
      aria-label={label}
      value={value}
      onChange={(e) => setValue(e.target.value)}
      className={className}
    >
      {children}
    </select>
  );
}
