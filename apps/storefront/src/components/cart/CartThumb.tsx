import { cx } from "@technova/ui";
import { IconCamera } from "@technova/ui/icons";
import Image from "next/image";

const sizeClass = {
  52: "size-13",
  // Order-detail rows (#923).
  56: "size-14",
  64: "size-16",
  72: "size-18",
  80: "size-20",
} as const;

export type CartThumbSize = keyof typeof sizeClass;

/** Product thumbnail for cart lines, the drawer and the checkout summary (decorative: alt=""). */
export function CartThumb({
  src,
  size = 64,
  className,
  card = false,
}: {
  src?: string | undefined;
  size?: CartThumbSize;
  className?: string;
  /** White tile (order rows). The cart keeps the page-grey tile. */
  card?: boolean;
}) {
  return (
    <span
      className={cx(
        "flex shrink-0 items-center justify-center overflow-hidden rounded-md",
        card ? "bg-surface-card" : "bg-surface-page",
        sizeClass[size],
        className,
      )}
    >
      {src ? (
        <Image
          src={src}
          alt=""
          width={size}
          height={size}
          sizes={`${size}px`}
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
