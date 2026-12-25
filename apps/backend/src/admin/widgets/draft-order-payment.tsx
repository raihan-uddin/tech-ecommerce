import { defineWidgetConfig } from "@medusajs/admin-sdk";
import type { AdminDraftOrder, DetailWidgetProps } from "@medusajs/framework/types";
import { Container, Label, RadioGroup, Text, toast } from "@medusajs/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Help, PageHeader } from "../components/notices";
import { useLang } from "../lib/i18n";
import { usePermissions } from "../lib/permissions";
import { apiGet, apiPost, errorText } from "../lib/sdk";

type Metadata = { payment_method?: string } | null;

const TITLE = { en: "How does the customer pay?", bn: "গ্রাহক কীভাবে টাকা দেবেন?" };
const CHOICES = [
  { value: "cod", label: { en: "Cash on delivery", bn: "ক্যাশ অন ডেলিভারি" } },
  { value: "showroom", label: { en: "Pay at showroom", bn: "শোরুমে পেমেন্ট" } },
];

/**
 * How the customer pays a phone or showroom order (issue 1934). Saved on the draft at once; Medusa's
 * "Convert to order" is refused without it, and then opens the order's payment.
 */
const DraftOrderPaymentWidget = ({ data: draft }: DetailWidgetProps<AdminDraftOrder>) => {
  const { t } = useLang();
  const { can } = usePermissions();
  const qc = useQueryClient();
  const key = ["draft-order-payment", draft.id];
  const q = useQuery({
    queryKey: key,
    queryFn: () =>
      apiGet<{ draft_order: { metadata: Metadata } }>(
        `/admin/draft-orders/${draft.id}?fields=id,metadata`,
      ),
  });
  const save = useMutation({
    mutationFn: (payment_method: string) =>
      apiPost(`/admin/draft-orders/${draft.id}/payment-method`, { payment_method }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: key });
      toast.success(t({ en: "Saved", bn: "সেভ হয়েছে" }));
    },
    onError: (e) => toast.error(t(errorText(e))),
  });

  return (
    <Container className="divide-y p-0">
      <PageHeader title={TITLE} level="h2" />
      {q.isError ? (
        <Text className="text-ui-fg-error px-6 py-4">{t(errorText(q.error))}</Text>
      ) : !q.data ? null : (
        <div className="flex flex-col gap-y-3 px-6 py-4">
          <RadioGroup
            value={
              save.isPending ? save.variables : (q.data.draft_order.metadata?.payment_method ?? "")
            }
            onValueChange={(v) => save.mutate(v)}
            disabled={!can("orders.create") || save.isPending}
            aria-label={t(TITLE)}
          >
            {CHOICES.map((c) => (
              <div key={c.value} className="flex items-center gap-x-2">
                <RadioGroup.Item value={c.value} id={`draft_payment_${c.value}`} />
                <Label htmlFor={`draft_payment_${c.value}`}>{t(c.label)}</Label>
              </div>
            ))}
          </RadioGroup>
          <Help
            en="Choose this before you press “Convert to order”. No money is recorded now."
            bn="“Convert to order” চাপার আগে এটি বেছে নিন। এখন কোনো টাকা রেকর্ড হবে না।"
          />
        </div>
      )}
    </Container>
  );
};

export const config = defineWidgetConfig({ zone: "draft_order.details.side.before" });

export default DraftOrderPaymentWidget;
