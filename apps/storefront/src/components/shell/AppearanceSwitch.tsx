import { cx } from "@technova/ui";
import { IconLightbulb } from "@technova/ui/icons";
import { APPEARANCE_SWITCH } from "../../lib/appearance.ts";

/**
 * Light / dark switch for shoppers (issue 360). Plain HTML: the script in lib/appearance.ts
 * handles the click and keeps `aria-checked` right (which is why React must not compare it), so
 * the switch costs no client JavaScript and shops without dark mode load nothing for it.
 */
export function AppearanceSwitch({ label }: { label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked="false"
      suppressHydrationWarning
      {...{ [APPEARANCE_SWITCH]: "" }}
      className={cx(
        "tap-target inline-flex items-center gap-1.5 rounded-sm text-caption font-semibold text-fg-secondary hover:text-brand-primary-text aria-checked:text-brand-primary-text",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
      )}
    >
      <IconLightbulb size={16} />
      {label}
    </button>
  );
}
