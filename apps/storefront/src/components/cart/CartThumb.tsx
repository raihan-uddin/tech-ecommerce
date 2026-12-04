import { cx } from "@technova/ui";
import { IconCamera } from "@technova/ui/icons";
import Image from "next/image";

/** Product thumbnail for cart lines, the drawer and the checkout summary (decorative: alt=""). */
export function CartThumb({
  src,
  className,
  size = "md",
}: {
  src?: string | undefined;
  className?: string;
  /** `sm` is the order-detail row (56 px). Cart and checkout stay 64. */
  size?: "md" | "sm";
}) {
  const px = size === "sm" ? 56 : 64;
  return (
    <span
      className={cx(
        "flex shrink-0 items-center justify-center overflow-hidden rounded-md bg-surface-page",
        size === "sm" ? "size-14" : "size-16",
        className,
      )}
    >
      {src ? (
        <Image
          src={src}
          alt=""
          width={px}
          height={px}
          sizes={`${px}px`}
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
