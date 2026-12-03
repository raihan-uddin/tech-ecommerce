import { cx } from "@technova/ui";
import { IconCamera } from "@technova/ui/icons";
import Image from "next/image";

/** Product thumbnail for cart lines, the drawer and the checkout summary (decorative: alt=""). */
export function CartThumb({ src, className }: { src?: string | undefined; className?: string }) {
  return (
    <span
      className={cx(
        "flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-md bg-surface-page",
        className,
      )}
    >
      {src ? (
        <Image
          src={src}
          alt=""
          width={64}
          height={64}
          sizes="64px"
          // SVG needs no resizing (and Next only optimises raster images).
          unoptimized={src.endsWith(".svg")}
          className="size-full object-contain"
        />
      ) : (
        <IconCamera size={20} className="text-fg-muted" />
      )}
    </span>
  );
}
