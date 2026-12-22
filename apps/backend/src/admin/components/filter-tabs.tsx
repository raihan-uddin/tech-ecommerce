import { Tabs } from "@medusajs/ui";
import type { ReactNode } from "react";

export type FilterTab<T extends string> = { value: T; label: ReactNode };

/**
 * Tabs that filter one list (order queue, products overview, SEO). A tab must control a panel, so
 * every tab gets one: the selected panel holds the list (`children`), the others stay empty and
 * hidden. Without them each tab's aria-controls names nothing (axe aria-valid-attr-value,
 * issue 1517).
 */
export function FilterTabs<T extends string>({
  value,
  onValueChange,
  tabs,
  lang,
  children,
}: {
  value: T;
  onValueChange: (value: T) => void;
  tabs: FilterTab<T>[];
  lang?: string;
  children: ReactNode;
}) {
  return (
    <Tabs value={value} onValueChange={(next) => onValueChange(next as T)}>
      <Tabs.List className="flex-wrap px-6 pt-3" lang={lang}>
        {tabs.map((tab) => (
          <Tabs.Trigger key={tab.value} value={tab.value}>
            {tab.label}
          </Tabs.Trigger>
        ))}
      </Tabs.List>
      {tabs.map((tab) => (
        // Mounted always so the tab's aria-controls resolves; `hidden` wins over Radix's own.
        <Tabs.Content key={tab.value} value={tab.value} forceMount hidden={tab.value !== value}>
          {tab.value === value && children}
        </Tabs.Content>
      ))}
    </Tabs>
  );
}
