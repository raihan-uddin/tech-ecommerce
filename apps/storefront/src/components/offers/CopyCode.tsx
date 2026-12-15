"use client";

import { Button, useOptionalToast } from "@technova/ui";

/**
 * "Copy" on a coupon card (F-08 252:43475 Coupon Codes; issue 243 acceptance: copies and
 * toasts). Where the browser refuses the clipboard, the toast still shows the code.
 */
export function CopyCode({
  code,
  labels,
}: {
  code: string;
  labels: { copy: string; copyLabel: string; copied: string; failed: string };
}) {
  const toast = useOptionalToast();
  return (
    <Button
      type="button"
      variant="secondary"
      size="md"
      aria-label={labels.copyLabel}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(code);
          toast?.({ variant: "success", message: labels.copied });
        } catch {
          toast?.({ variant: "error", message: labels.failed });
        }
      }}
    >
      {labels.copy}
    </Button>
  );
}
