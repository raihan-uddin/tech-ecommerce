import { cx } from "@technova/ui";
import { BRANDS } from "../../lib/messages.ts";

/** A brand's logo in a tile; an empty tile, named for screen readers, without one. */
export function BrandLogo({
  src,
  alt = "",
  className = "h-10 w-16",
}: {
  src: string | null;
  alt?: string;
  className?: string;
}) {
  const box = cx("shrink-0 rounded-xl border border-line-default bg-surface-tile", className);
  if (!src || !/^(https?:\/\/|\/)/.test(src)) {
    return <span role="img" aria-label={BRANDS.noLogo} className={cx(box, "inline-block")} />;
  }
  // The shop's media host is not known at build time, so no next/image here.
  return <img src={src} alt={alt} loading="lazy" className={cx(box, "object-contain p-1")} />;
}
