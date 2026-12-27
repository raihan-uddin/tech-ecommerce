import { Button, Drawer, Input, Label, Text, toast } from "@medusajs/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { missingOf, takaTyped, type PaidLessRow } from "../lib/cod-cash";
import { useLang } from "../lib/i18n";
import { formatTaka } from "../lib/money";
import { apiPost, errorText } from "../lib/sdk";
import { Help } from "./notices";

/** Records money that came in after staff recorded that the customer paid less (issue 1965). */
export function LateCash({ row }: { row: PaidLessRow }) {
  const { lang, t } = useLang();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const missing = missingOf(row);
  const amount = takaTyped(typed);
  const ok = amount !== null && amount >= 1 && amount <= missing;
  const wrong = typed.trim() !== "" && !ok;
  const label = t({ en: "Record later money", bn: "পরে আসা টাকা রেকর্ড করুন" });
  const field = `late-cash-${row.payment_id}`;
  const save = useMutation({
    mutationFn: () =>
      apiPost(`/admin/orders/${row.order_id}/late-cash`, {
        payment_id: row.payment_id,
        amount,
        missing,
        recorded: row.recorded,
      }),
    onSuccess: () => {
      const x = formatTaka(amount!);
      toast.success(t({ en: `Recorded: ${x}`, bn: `রেকর্ড হয়েছে: ${x}` }));
      setOpen(false);
    },
    onError: (e) => toast.error(t(errorText(e))),
    // Also after an error: the amounts may be others now.
    onSettled: () => {
      setTyped("");
      qc.invalidateQueries({ queryKey: ["cod-cash"] });
      qc.invalidateQueries({ queryKey: ["orders"] });
      qc.invalidateQueries({ queryKey: ["order-helper"] });
    },
  });
  return (
    <Drawer open={open} onOpenChange={setOpen}>
      <Drawer.Trigger asChild>
        <Button size="small" variant="secondary" aria-label={`${label}: #${row.display_id}`}>
          {label}
        </Button>
      </Drawer.Trigger>
      <Drawer.Content lang={lang}>
        <Drawer.Header>
          <Drawer.Title>
            {t({
              en: `Money that came later: order #${row.display_id}`,
              bn: `পরে আসা টাকা: অর্ডার #${row.display_id}`,
            })}
          </Drawer.Title>
        </Drawer.Header>
        <Drawer.Body className="flex flex-col gap-y-4 overflow-y-auto">
          <Text size="small">
            {t({
              en: `${formatTaka(row.to_collect)} was to be collected. ${formatTaka(missing)} of it has not come in.`,
              bn: `${formatTaka(row.to_collect)} নেওয়ার কথা ছিল। এর মধ্যে ${formatTaka(missing)} এখনো আসেনি।`,
            })}
          </Text>
          <Help
            en="Record it only when the shop has the money. This cannot be undone here. Nothing is refunded by itself: if the customer has now paid too much, tell the Owner, who decides."
            bn="টাকা দোকানে পৌঁছালে তবেই রেকর্ড করুন। এখান থেকে আর বদলানো যাবে না। কোনো টাকা নিজে থেকে রিফান্ড হয় না: গ্রাহকের দেওয়া টাকা এখন বেশি হয়ে গেলে মালিককে জানান, তিনি সিদ্ধান্ত নেবেন।"
          />
          <div className="flex flex-col gap-y-1">
            <Label size="xsmall" htmlFor={field}>
              {t({ en: "Money received (৳)", bn: "কত টাকা পেয়েছেন (৳)" })}
            </Label>
            <Input
              id={field}
              className="w-40"
              inputMode="numeric"
              autoComplete="off"
              aria-invalid={wrong}
              aria-describedby={wrong ? `${field}-wrong` : undefined}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
            />
            {wrong && (
              <Text id={`${field}-wrong`} size="small" className="text-ui-fg-error" role="alert">
                {t({
                  en: `Write a whole amount from ৳1 to ${formatTaka(missing)}. Did more come in? Record nothing and ask the Owner.`,
                  bn: `৳1 থেকে ${formatTaka(missing)} পর্যন্ত পূর্ণ টাকার অঙ্ক লিখুন। এর চেয়ে বেশি টাকা এসেছে? কিছু রেকর্ড করবেন না, মালিককে জিজ্ঞেস করুন।`,
                })}
              </Text>
            )}
          </div>
        </Drawer.Body>
        <Drawer.Footer>
          <Drawer.Close asChild>
            <Button variant="secondary">{t({ en: "Cancel", bn: "বাতিল" })}</Button>
          </Drawer.Close>
          <Button disabled={!ok} isLoading={save.isPending} onClick={() => save.mutate()}>
            {label}
          </Button>
        </Drawer.Footer>
      </Drawer.Content>
    </Drawer>
  );
}
