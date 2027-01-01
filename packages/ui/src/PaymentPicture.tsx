"use client";

import { useState, type ReactNode } from "react";

/**
 * The picture in a payment method's tile: the uploaded logo, or the icon when there is none or it
 * does not load (issue 2267). Give it the logo's address as `key`, so that a new one is tried.
 */
export function PaymentPicture({
  icon,
  logo,
}: {
  icon?: ReactNode;
  logo?: { url: string; width: number; height: number } | undefined;
}) {
  const [broken, setBroken] = useState(false);
  if (logo && !broken) {
    return (
      <span
        aria-hidden
        className="flex h-7 max-w-20 min-w-7 shrink-0 items-center justify-center overflow-hidden rounded-md border border-line-default bg-surface-card md:max-lg:hidden lg:h-7.5 lg:min-w-7.5"
      >
        {/* Decorative (the name follows). A square logo fills the icon's tile; a wide one
            widens it, up to 80 px, so that it stays readable. */}
        <img
          // It may have failed before the page's scripts were ready to hear of it.
          ref={(img) => {
            if (img?.complete && !img.naturalWidth) setBroken(true);
          }}
          onError={() => setBroken(true)}
          src={logo.url}
          alt=""
          width={logo.width}
          height={logo.height}
          className="h-full w-auto object-contain"
        />
      </span>
    );
  }
  return icon ? (
    <span
      aria-hidden
      className="flex size-7 shrink-0 items-center justify-center rounded-md bg-brand-primary text-brand-on-primary md:max-lg:hidden lg:size-7.5"
    >
      {icon}
    </span>
  ) : null;
}
