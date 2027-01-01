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
    <div className="flex items-center gap-2 md:gap-3">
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
