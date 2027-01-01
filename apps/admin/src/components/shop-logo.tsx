"use client";

import { useEffect, useRef, useState } from "react";
import type { LoginBrand } from "../lib/login-brand.ts";

/**
 * The shop's logo on the sign-in page (issue 2369); its name when there is no logo or the logo
 * does not load.
 */
export function ShopLogo({ brand }: { brand: LoginBrand }) {
  const img = useRef<HTMLImageElement>(null);
  const [failed, setFailed] = useState(false);
  // An image that failed before the script ran fires no onError any more.
  useEffect(() => {
    const el = img.current;
    if (el?.complete && el.naturalWidth === 0) setFailed(true);
  }, []);

  if (brand.logoUrl && !failed) {
    return (
      // The logo lives on the shop's own site, not known at build time: no next/image.
      <img
        ref={img}
        src={brand.logoUrl}
        alt={brand.name ?? ""}
        onError={() => setFailed(true)}
        className="h-10 w-auto max-w-full self-start object-contain"
      />
    );
  }
  if (!brand.name) return null;
  return <p className="text-h3 font-semibold text-fg-primary">{brand.name}</p>;
}
