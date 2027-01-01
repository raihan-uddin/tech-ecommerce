"use client";

import { Drawer, cx } from "@technova/ui";
import {
  IconBolt,
  IconEdit,
  IconGift,
  IconGrid,
  IconHome,
  IconMenu,
  IconMonitor,
  IconPackage,
  IconPlug,
  IconSearch,
  IconUsers,
  IconWrench,
  type IconProps,
} from "@technova/ui/icons";
import { usePathname } from "next/navigation";
import { useState, type ComponentType } from "react";
import { SHELL } from "../lib/messages.ts";
import type { RailItem } from "../lib/nav.ts";

export const ICONS: Record<string, ComponentType<IconProps>> = {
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

function isCurrent(item: RailItem, path: string): boolean {
  if (item.external) return false;
  return item.href === "/" ? path === "/" : path === item.href || path.startsWith(`${item.href}/`);
}

function RailLink({ item, current, wide }: { item: RailItem; current: boolean; wide?: boolean }) {
  const Icon = ICONS[item.id] ?? IconHome;
  return (
    <a
      href={item.href}
      aria-current={current ? "page" : undefined}
      target={item.external ? "_blank" : undefined}
      rel={item.external ? "noreferrer" : undefined}
      className={cx(
        "flex items-center rounded-tile transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
        wide
          ? "min-h-12 w-full gap-3 px-3 text-body"
          : "w-full flex-col gap-1 px-0.5 py-2 text-center text-nano md:px-1.5",
        current
          ? "bg-surface-dark-active text-fg-inverse"
          : "text-fg-inverse-subtle hover:bg-surface-dark-2 hover:text-fg-inverse",
      )}
    >
      <Icon size={20} />
      <span>
        {item.label}
        {item.external ? <span className="sr-only">{SHELL.newTab}</span> : null}
      </span>
    </a>
  );
}

/** B · Modern's icon rail (149:2436), from md up. */
export function Rail({ items, mark }: { items: RailItem[]; mark: string }) {
  const path = usePathname();
  return (
    <div className="hidden shrink-0 self-stretch md:block">
      <nav
        aria-label={SHELL.railLabel}
        className="sticky top-4 flex max-h-[calc(100dvh-(--spacing(8)))] min-h-[calc(100dvh-(--spacing(8)))] w-22 flex-col items-center gap-1.5 overflow-y-auto rounded-rail bg-surface-dark px-3 py-4 focus-inverse"
      >
        <span className="mb-3 flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand-primary text-h3 font-extrabold text-brand-on-primary">
          {mark || "A"}
        </span>
        {items.map((item) => (
          <RailLink key={item.id} item={item} current={isCurrent(item, path)} />
        ))}
      </nav>
    </div>
  );
}

const PHONE_BAR = 4;

/**
 * Below md the rail becomes a bottom bar: the first four places and "More", which opens every
 * place in a drawer (issue 2360, owner: responsive).
 */
export function PhoneNav({ items }: { items: RailItem[] }) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const bar = items.slice(0, PHONE_BAR);
  const moreCurrent = items.slice(PHONE_BAR).some((item) => isCurrent(item, path));
  return (
    <>
      <nav
        aria-label={SHELL.railLabel}
        className="fixed inset-x-2 bottom-2 z-40 grid grid-cols-5 gap-1 rounded-rail bg-surface-dark p-1.5 pb-[max(--spacing(1.5),env(safe-area-inset-bottom))] shadow-overlay focus-inverse md:hidden"
      >
        {bar.map((item) => (
          <RailLink key={item.id} item={item} current={isCurrent(item, path)} />
        ))}
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(true)}
          className={cx(
            "flex w-full flex-col items-center gap-1 rounded-tile px-0.5 py-2 text-nano transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
            moreCurrent ? "bg-surface-dark-active text-fg-inverse" : "text-fg-inverse-subtle",
          )}
        >
          <IconMenu size={20} />
          {SHELL.more}
        </button>
      </nav>
      <Drawer
        open={open}
        onClose={() => setOpen(false)}
        title={SHELL.menuTitle}
        closeLabel={SHELL.palette.close}
        side="left"
      >
        <nav
          aria-label={SHELL.menuTitle}
          className="flex flex-col gap-1 rounded-rail bg-surface-dark p-2 focus-inverse"
        >
          {items.map((item) => (
            <RailLink key={item.id} item={item} current={isCurrent(item, path)} wide />
          ))}
        </nav>
      </Drawer>
    </>
  );
}
