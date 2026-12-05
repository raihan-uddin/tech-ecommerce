import type { Locale } from "next-intl";
import { href, type CategoryNode } from "../../lib/catalog/categories.ts";
import { routes } from "../../lib/routes.ts";
import type { StatusLink } from "./StatusPage.tsx";

export interface StatusLinkLabels {
  builder: string;
  track: string;
  help: string;
}

export interface StatusLinkOptions {
  /** The client's category tree. The first two top-level categories become pills; none when empty. */
  tree?: readonly CategoryNode[];
  /** `site.features.packageBuilder`: no pill for a feature the client does not have. */
  builder?: boolean;
  /** Whether the client has a Help Center page (`hasContentPage("help", locale)`). */
  help?: boolean;
}

/** Quick links under the status search. Track Order is desktop-only: M37 shows four pills. */
export function statusLinks(
  locale: Locale,
  labels: StatusLinkLabels,
  { tree = [], builder = false, help = false }: StatusLinkOptions = {},
): StatusLink[] {
  const links: StatusLink[] = tree
    .slice(0, 2)
    .map((node) => ({ href: href(node.path, locale), label: node.name }));
  if (builder) links.push({ href: href(routes.builder, locale), label: labels.builder });
  links.push({ href: href(routes.trackOrder, locale), label: labels.track, desktopOnly: true });
  if (help) links.push({ href: href(routes.help, locale), label: labels.help });
  return links;
}
