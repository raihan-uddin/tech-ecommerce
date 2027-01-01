import type { PaletteEntry } from "../lib/nav.ts";
import { CommandPalette } from "./command-palette.tsx";
import { ShopStatus } from "./shop-status.tsx";
import { UserMenu } from "./user-menu.tsx";

/**
 * B · Modern's command bar (149:2485): search and ⌘K, the shop's status, the account. Copilot is
 * left out until it works (issue 2360).
 */
export function TopBar({
  storeHost,
  role,
  entries,
  canSearchProducts,
  mark,
}: {
  storeHost: string;
  role: string;
  entries: readonly PaletteEntry[];
  canSearchProducts: boolean;
  mark: string;
}) {
  return (
    // Sticky with the page's colour behind it, so content scrolls under it (B06 149:2485). Its
    // height is --admin-bar (app/globals.css), which sticky table headers and scroll-padding use.
    <div
      data-top-bar=""
      className="sticky top-0 z-40 -mt-3 flex h-(--admin-bar) items-center gap-2 bg-surface-page pt-3 pb-1 md:-mt-4 md:gap-3 md:pt-4"
    >
      <span
        aria-hidden
        className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand-primary text-h3 font-extrabold text-brand-on-primary md:hidden"
      >
        {mark || "A"}
      </span>
      <div className="flex min-w-0 flex-1 justify-end md:justify-start">
        <CommandPalette entries={entries} canSearchProducts={canSearchProducts} />
      </div>
      <ShopStatus host={storeHost} />
      <UserMenu role={role} />
    </div>
  );
}
