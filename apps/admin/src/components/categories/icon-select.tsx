"use client";

import { Select } from "@technova/ui";
import * as iconSet from "@technova/ui/icons";
import type { ComponentType } from "react";
import { CATEGORIES } from "../../lib/messages.ts";

const T = CATEGORIES.menus;

/** The shop's icon set by the name the storefront reads: `IconNetworkSwitch` is "network-switch". */
const ICONS = Object.entries(iconSet)
  .filter(([key]) => /^Icon[A-Z0-9]/.test(key))
  .map(([key, Icon]) => ({
    name: key
      .slice(4)
      .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
      .toLowerCase(),
    Icon: Icon as ComponentType<{ size?: number }>,
  }))
  .sort((a, b) => a.name.localeCompare(b.name));

export function IconSelect({
  value,
  disabled,
  onChange,
}: {
  value: string;
  disabled: boolean;
  onChange: (icon: string) => void;
}) {
  const Icon = ICONS.find((i) => i.name === value)?.Icon;
  // A saved name that is no longer in the set stays as it is.
  const names = [...(value && !Icon ? [value] : []), ...ICONS.map((i) => i.name)];
  return (
    <div className="flex items-start gap-3">
      <Select
        className="min-w-0 flex-1"
        label={T.icon}
        helper={T.iconHelp}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        options={[
          { value: "", label: T.noIcon },
          ...names.map((name) => ({ value: name, label: name.replaceAll("-", " ") })),
        ]}
      />
      {Icon ? (
        <span aria-hidden className="mt-8 shrink-0 text-fg-secondary">
          <Icon size={24} />
        </span>
      ) : null}
    </div>
  );
}
