"use client";

import { Alert, Button } from "@technova/ui";
import { useState } from "react";
import type { MarginRefusal as Code } from "../../lib/price.ts";
import { MARGIN_RULE as T } from "../../lib/messages.ts";
import { TextField } from "../ui/index.ts";

/**
 * The server refused a price below cost plus the minimum margin (issue 2435): why, and for the
 * Owner a reason to save it anyway.
 */
export function MarginRefusal({
  code,
  owner,
  lowest,
  reason,
  onReason,
  saving,
  onBack,
  onSave,
}: {
  code: Code;
  owner: boolean;
  /** The lowest price that keeps the margin, formatted; only for `cost.view`. */
  lowest?: string | null;
  /** Kept by the form around it, so it is still there after a save that failed for another reason. */
  reason: string;
  onReason: (reason: string) => void;
  /** The save with the reason runs: the panel stays, and does not save twice. */
  saving: boolean;
  onBack: () => void;
  onSave: (reason: string) => void;
}) {
  const ask = owner && code === "below_margin";
  const [tried, setTried] = useState(false);
  const ready = reason.trim().length >= 3;
  const save = () => {
    if (saving) return;
    if (ready) onSave(reason.trim());
    else setTried(true);
  };
  return (
    <div className="flex flex-col gap-3">
      <Alert variant="warning" live title={code === "below_margin" ? T.title : T.hiddenTitle}>
        {code === "needs_cost_view" ? T.hidden : ask ? T.owner : T.others}
        {code === "below_margin" && lowest ? ` ${T.lowest(lowest)}` : null}
      </Alert>
      {ask ? (
        <TextField
          label={T.reason}
          value={reason}
          readOnly={saving}
          onValueChange={onReason}
          onKeyDown={(e) => {
            // Not the form around it, which would save without the reason.
            if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
            e.preventDefault();
            save();
          }}
          maxLength={500}
          error={tried && !ready ? T.reasonNeeded : null}
        />
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" onClick={onBack} disabled={saving}>
          {T.back}
        </Button>
        {ask ? (
          <Button onClick={save} loading={saving}>
            {T.confirm}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
