import { Button, Label, Text, Textarea } from "@medusajs/ui";
import { useState } from "react";
import { useLang, type Text as Pair } from "../lib/i18n";
import { usePermissions } from "../lib/permissions";

/**
 * The Owner's reason to save a price below cost plus the minimum margin (issue 2435). Nothing for
 * any other role: the server takes it from the Owner only.
 */
export function MarginReason({
  id,
  label = { en: "Why this price?", bn: "কেন এই দাম?" },
  button = { en: "Save with this reason", bn: "এই কারণ দিয়ে সেভ করুন" },
  pending,
  onSave,
}: {
  id: string;
  label?: Pair;
  button?: Pair;
  pending: boolean;
  onSave: (reason: string) => void;
}) {
  const { t } = useLang();
  const { me } = usePermissions();
  const [reason, setReason] = useState("");
  if (me?.role !== "owner") return null;
  return (
    <div className="flex flex-col gap-y-2">
      <Label htmlFor={id} size="small">
        {t(label)}
      </Label>
      <Textarea
        id={id}
        rows={2}
        maxLength={500}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
      />
      <Text size="small" className="text-ui-fg-subtle">
        {t({
          en: "The reason goes to the activity log. Don't write cost prices here.",
          bn: "কারণটি অ্যাক্টিভিটি লগে থাকবে। এখানে কেনা দাম লিখবেন না।",
        })}
      </Text>
      <Button
        size="small"
        variant="secondary"
        className="self-start"
        disabled={reason.trim().length < 3}
        isLoading={pending}
        onClick={() => onSave(reason.trim())}
      >
        {t(button)}
      </Button>
    </div>
  );
}
