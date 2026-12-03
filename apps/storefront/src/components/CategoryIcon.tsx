import * as icons from "@technova/ui/icons";
import type { IconProps } from "@technova/ui/icons";
import type { ComponentType } from "react";

/**
 * Icon for a category: metadata `icon` (an icon-set name such as "camera" or "network-switch",
 * set in Medusa admin), else a generic grid. Decorative (aria-hidden by the icon component).
 */
export function CategoryIcon({
  name,
  size = 24,
}: {
  name?: string | undefined;
  size?: IconProps["size"];
}) {
  const key = `Icon${(name ?? "")
    .split(/[-_\s]+/)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join("")}`;
  const found = (icons as unknown as Record<string, ComponentType<IconProps> | undefined>)[key];
  const Comp = found ?? icons.IconGrid;
  return <Comp size={size} />;
}
