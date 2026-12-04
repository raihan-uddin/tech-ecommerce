import type { Locale } from "next-intl";
import { findCategoryPath, href, type CategoryNode } from "../../lib/catalog/categories.ts";
import { routes } from "../../lib/routes.ts";
import type { StatusLink } from "./StatusPage.tsx";

/** Used when the catalogue cannot be read (the 404 page must still render). */
export const CAMERA_PATH = "/cctv-camera/ip-camera";
export const RECORDER_PATH = "/recorder";

export function statusCategoryPaths(tree: readonly CategoryNode[]): {
  cameras: string;
  recorders: string;
} {
  return {
    cameras: findCategoryPath(tree, "ip-camera") ?? CAMERA_PATH,
    recorders: findCategoryPath(tree, "recorder") ?? RECORDER_PATH,
  };
}

export interface StatusLinkLabels {
  cameras: string;
  recorders: string;
  builder: string;
  track: string;
  help: string;
}

/** Quick links under the status search. Track Order is desktop-only: M37 shows four pills. */
export function statusLinks(
  locale: Locale,
  labels: StatusLinkLabels,
  paths: { cameras: string; recorders: string },
): StatusLink[] {
  return [
    { href: href(paths.cameras, locale), label: labels.cameras },
    { href: href(paths.recorders, locale), label: labels.recorders },
    { href: href(routes.builder, locale), label: labels.builder },
    { href: href(routes.trackOrder, locale), label: labels.track, desktopOnly: true },
    { href: href(routes.help, locale), label: labels.help },
  ];
}
