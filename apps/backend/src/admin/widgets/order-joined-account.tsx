import { defineWidgetConfig } from "@medusajs/admin-sdk";
import type { AdminOrder, DetailWidgetProps } from "@medusajs/framework/types";
import { Button, Container, toast, usePrompt } from "@medusajs/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Help } from "../components/notices";
import { shortDay } from "../lib/dates";
import { useLang } from "../lib/i18n";
import { usePermissions } from "../lib/permissions";
import { apiDelete, apiGet, errorText } from "../lib/sdk";

/**
 * An order placed without signing in that joined this customer's account by its email and mobile
 * number (issue 2112), and the way back when the customer says that it is not theirs. The server
 * checks every rule again.
 */
const OrderJoinedAccountWidget = ({ data: order }: DetailWidgetProps<AdminOrder>) => {
  const { lang, t } = useLang();
  const { can } = usePermissions();
  const prompt = usePrompt();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["orders", "detail", order.id, "joined-account", order.customer_id],
    queryFn: () => apiGet<{ joined_at: string | null }>(`/admin/orders/${order.id}/joined-account`),
    enabled: can("orders.view"),
  });
  const move = useMutation({
    mutationFn: () => apiDelete(`/admin/orders/${order.id}/joined-account`),
    onSuccess: () =>
      toast.success(t({ en: "Moved back to guest", bn: "গেস্টের কাছে ফেরানো হয়েছে" })),
    onError: (e) => toast.error(t(errorText(e))),
    onSettled: () => qc.invalidateQueries({ queryKey: ["orders"] }),
  });
  const at = q.data?.joined_at;
  if (!at) return null;
  const button = { en: "Move back to guest", bn: "গেস্টের কাছে ফিরিয়ে দিন" };
  async function submit() {
    const ok = await prompt({
      title: t({
        en: "Move this order back to guest?",
        bn: "অর্ডারটি গেস্টের কাছে ফিরিয়ে দেবেন?",
      }),
      description: t({
        en: "This customer will no longer see the order in their account. It will not be added to an account by itself again.",
        bn: "এই গ্রাহক তাঁর অ্যাকাউন্টে অর্ডারটি আর দেখতে পাবেন না। এটি আর নিজে থেকে কোনো অ্যাকাউন্টে যোগ হবে না।",
      }),
      confirmText: t(button),
      cancelText: t({ en: "Keep it", bn: "রেখে দিন" }),
    });
    if (ok) move.mutate();
  }
  return (
    <Container lang={lang} className="flex flex-col gap-y-2 px-6 py-4" data-testid="joined-account">
      <Help
        en={`This order was placed without signing in and was added to this customer's account on ${shortDay(at, "en")}.`}
        bn={`অর্ডারটি লগইন না করে করা হয়েছিল। ${shortDay(at, "bn")} তারিখে এটি এই গ্রাহকের অ্যাকাউন্টে যোগ হয়েছে।`}
      />
      {can("orders.edit") && (
        <div className="flex justify-end">
          <Button size="small" variant="secondary" isLoading={move.isPending} onClick={submit}>
            {t(button)}
          </Button>
        </div>
      )}
    </Container>
  );
};

export const config = defineWidgetConfig({ zone: "order.details.side.after" });

export default OrderJoinedAccountWidget;
