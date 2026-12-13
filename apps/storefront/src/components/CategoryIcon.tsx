import * as icons from "@technova/ui/icons";
import type { IconProps } from "@technova/ui/icons";
import type { ComponentType } from "react";

/**
 * Icon for a category: metadata `icon` (an icon-set name such as "camera" or "network-switch",
 * set in Medusa admin), else a generic grid. Decorative (aria-hidden by the icon component).
 */
type IconComponent = ComponentType<IconProps>;

function iconFor(name: string | undefined): IconComponent | undefined {
  const key = `Icon${(name ?? "")
    .split(/[-_\s]+/)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join("")}`;
  return (icons as unknown as Record<string, IconComponent | undefined>)[key];
}

/** True when `name` is an icon of the set (the test over the client imports uses it). */
export function hasCategoryIcon(name: string): boolean {
  return iconFor(name) !== undefined;
}

export function CategoryIcon({
  name,
  size = 24,
}: {
  name?: string | undefined;
  size?: IconProps["size"];
}) {
  const Comp = iconFor(name) ?? icons.IconGrid;
  return <Comp size={size} />;
}
