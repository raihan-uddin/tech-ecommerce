"use client";

import {
  IconBolt,
  IconEdit,
  IconGift,
  IconGrid,
  IconHome,
  IconMonitor,
  IconPackage,
  IconPlug,
  IconSearch,
  IconUsers,
  IconWrench,
  type IconProps,
} from "@technova/ui/icons";
import { usePathname } from "next/navigation";
import type { ComponentType } from "react";
import type { RailItem } from "../lib/nav.ts";

const ICONS: Record<string, ComponentType<IconProps>> = {
  home: IconHome,
  orders: IconPackage,
  catalogue: IconGrid,
  promotions: IconGift,
  automations: IconBolt,
  "site-editor": IconEdit,
  seo: IconSearch,
  customers: IconUsers,
  insights: IconMonitor,
  apps: IconPlug,
  settings: IconWrench,
};

export function Rail({ items, mark }: { items: RailItem[]; mark: string }) {
  const path = usePathname();
  return (
    <nav
      aria-label="Admin"
      className="flex max-h-dvh w-16 shrink-0 flex-col items-center gap-1 overflow-y-auto rounded-tile bg-surface-dark px-1 py-3 text-fg-inverse focus-inverse md:w-20 md:px-2 md:py-4"
    >
      <span className="mb-2 flex size-10 items-center justify-center rounded-lg bg-brand-primary font-bold text-brand-on-primary">
        {mark || "A"}
      </span>
      {items.map((item) => {
        const Icon = ICONS[item.id] ?? IconHome;
        const current = item.external
          ? false
          : item.href === "/"
            ? path === "/"
            : path === item.href || path.startsWith(`${item.href}/`);
        return (
          <a
            key={item.id}
            href={item.href}
            aria-current={current ? "page" : undefined}
            target={item.external ? "_blank" : undefined}
            rel={item.external ? "noreferrer" : undefined}
            className={
              current
                ? "flex w-full flex-col items-center gap-1 rounded-lg bg-surface-dark-2 px-1 py-2 text-center text-fg-inverse focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
                : "flex w-full flex-col items-center gap-1 rounded-lg px-1 py-2 text-center text-fg-inverse-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
            }
          >
            <Icon size={20} />
            <span className="text-caption">
              {item.label}
              {item.external ? <span className="sr-only"> (opens in a new tab)</span> : null}
            </span>
          </a>
        );
      })}
    </nav>
  );
}
