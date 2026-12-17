import Image from "next/image";
import { NoPhoto } from "../product/NoPhoto.tsx";
import type { GuidePicture } from "../../lib/cms/present.ts";

/** Cover art, or the shared no-photo mark. The parent sets the box; this fills it. */
export function GuideImage({
  image,
  sizes,
  label,
}: {
  image: GuidePicture | null;
  sizes: string;
  label?: string;
}) {
  return (
    <span className="relative block aspect-8/5 w-full overflow-hidden rounded-lg bg-surface-page">
      {image ? (
        <Image src={image.url} alt={image.alt} fill sizes={sizes} className="object-cover" />
      ) : (
        <NoPhoto label={label} />
      )}
    </span>
  );
}
