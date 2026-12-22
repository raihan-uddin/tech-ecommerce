import { Tabs } from "@medusajs/ui";
import { useId, type ReactNode } from "react";

export type FilterTab<T extends string> = { value: T; label: ReactNode };

/**
 * Tabs that filter one list (order queue, products overview, SEO). The list (`children`) is
 * rendered once, in one panel that every tab controls, so switching tabs never remounts it (open
 * dialogs and half-filled forms keep their state). Each tab's aria-controls names that panel,
 * and the panel is labelled by the selected tab (axe aria-valid-attr-value, issue 1517).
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
  const panelId = useId();
  const tabId = (tab: string) => `${panelId}-tab-${tab}`;
  return (
    <Tabs value={value} onValueChange={(next) => onValueChange(next as T)}>
      <Tabs.List className="flex-wrap px-6 pt-3" lang={lang}>
        {tabs.map((tab) => (
          // Our id and aria-controls replace Radix's, which name a panel per tab.
          <Tabs.Trigger
            key={tab.value}
            value={tab.value}
            id={tabId(tab.value)}
            aria-controls={panelId}
          >
            {tab.label}
          </Tabs.Trigger>
        ))}
      </Tabs.List>
      <div role="tabpanel" id={panelId} aria-labelledby={tabId(value)}>
        {children}
      </div>
    </Tabs>
  );
}
