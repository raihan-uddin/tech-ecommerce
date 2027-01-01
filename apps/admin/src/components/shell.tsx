import type { ReactNode } from "react";
import { siteEditorHref, visibleRail, type RailItem } from "../lib/nav.ts";
import { Rail } from "./rail.tsx";
import { TopBar } from "./top-bar.tsx";

export function Shell({
  hidden,
  permissions,
  storeHost,
  mark,
  children,
}: {
  hidden: readonly string[];
  permissions: readonly string[];
  storeHost: string;
  mark: string;
  children: ReactNode;
}) {
  const editor = siteEditorHref(storeHost);
  const items: RailItem[] = visibleRail(hidden, permissions).map((item) =>
    item.id === "site-editor" && editor ? { ...item, href: editor, external: true } : item,
  );
  return (
    <div className="flex min-h-dvh items-start gap-3 bg-surface-page p-3 md:gap-4 md:p-4">
      <a
        href="#content"
        className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-surface-card focus:p-2 focus:text-fg-primary"
      >
        Skip to content
      </a>
      <Rail items={items} mark={mark} />
      <div className="flex min-w-0 flex-1 flex-col gap-4">
        <TopBar storeHost={storeHost} />
        <div id="content">{children}</div>
      </div>
    </div>
  );
}
