import type { ReactNode } from "react";
import { SHELL } from "../lib/messages.ts";
import {
  paletteEntries,
  siteEditorHref,
  visibleRail,
  withFallbacks,
  type RailItem,
} from "../lib/nav.ts";
import { PhoneNav, Rail } from "./rail.tsx";
import { TopBar } from "./top-bar.tsx";

export function Shell({
  hidden,
  permissions,
  role,
  storeHost,
  mark,
  children,
}: {
  hidden: readonly string[];
  permissions: readonly string[];
  role: string;
  storeHost: string;
  mark: string;
  children: ReactNode;
}) {
  const editor = siteEditorHref(storeHost);
  const items: RailItem[] = withFallbacks(
    visibleRail(hidden, permissions).map((item) =>
      item.id === "site-editor" && editor ? { ...item, href: editor, external: true } : item,
    ),
    storeHost,
  );
  // Products are searched only where they can be opened: the role may view the catalogue and
  // the shop has not hidden its menu item (hidden_menu).
  return (
    <div className="flex min-h-dvh items-start gap-5 bg-surface-page p-3 max-md:pb-28 md:p-4">
      <a
        href="#content"
        className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:rounded-lg focus:bg-surface-card focus:p-2 focus:text-fg-primary"
      >
        {SHELL.skip}
      </a>
      {/* No overflow clipping on any ancestor: the rail, the top bar and tables' headers stick. */}
      <Rail items={items} mark={mark} />
      <div className="flex min-w-0 flex-1 flex-col gap-4.5">
        <TopBar
          storeHost={storeHost}
          role={role}
          mark={mark}
          entries={paletteEntries(items, permissions)}
          canSearchProducts={
            permissions.includes("catalogue.view") && items.some((i) => i.id === "catalogue")
          }
        />
        <div id="content" tabIndex={-1} className="min-w-0 outline-none">
          {children}
        </div>
      </div>
      <PhoneNav items={items} />
    </div>
  );
}
