import { defineWidgetConfig } from "@medusajs/admin-sdk";
import type { AdminCustomer, DetailWidgetProps } from "@medusajs/framework/types";
import { Button, Container, Text, toast, usePrompt } from "@medusajs/ui";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { PageHeader } from "../components/notices";
import { useLang } from "../lib/i18n";
import { usePermissions } from "../lib/permissions";
import { apiGet, apiPost, errorText } from "../lib/sdk";
import { OWNER_ROLE } from "../lib/staff";

/**
 * Personal data requests (security review M2, docs/runbooks/personal-data-requests.md): the
 * Owner downloads everything the shop holds about this customer, or erases their personal
 * details. Both are audited on the server, which also refuses every other role.
 */
const CustomerPersonalDataWidget = ({ data: customer }: DetailWidgetProps<AdminCustomer>) => {
  const { lang, t } = useLang();
  const { me } = usePermissions();
  const prompt = usePrompt();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  if (me?.role !== OWNER_ROLE) return null;
  const erased = !!(customer.metadata as { erased_at?: string } | null)?.erased_at;

  const download = async () => {
    setBusy(true);
    try {
      const data = await apiGet<unknown>(`/admin/customers/${customer.id}/personal-data`);
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
      );
      const a = document.createElement("a");
      a.href = url;
      a.download = `customer-${customer.id}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      toast.error(t(errorText(err)));
    } finally {
      setBusy(false);
    }
  };

  const erase = async () => {
    const ok = await prompt({
      title: t({ en: "Erase this customer's personal data?", bn: "এই গ্রাহকের ব্যক্তিগত তথ্য মুছবেন?" }),
      description: t({
        en: "Name, phone, email and addresses are removed from the account, orders, deliveries, reviews, questions, alerts and requests, and the customer can no longer sign in. Orders and amounts stay. This cannot be undone.",
        bn: "অ্যাকাউন্ট, অর্ডার, ডেলিভারি, রিভিউ, প্রশ্ন, অ্যালার্ট ও অনুরোধ থেকে নাম, ফোন, ইমেইল ও ঠিকানা মুছে যাবে, আর গ্রাহক আর লগইন করতে পারবেন না। অর্ডার ও টাকার হিসাব থাকবে। এটি আর ফেরানো যাবে না।",
      }),
      verificationText: "ERASE",
      confirmText: t({ en: "Erase", bn: "মুছুন" }),
      cancelText: t({ en: "Cancel", bn: "বাতিল" }),
    });
    if (!ok) return;
    setBusy(true);
    try {
      await apiPost(`/admin/customers/${customer.id}/erase`, { confirm: "ERASE" });
      toast.success(t({ en: "Personal data erased", bn: "ব্যক্তিগত তথ্য মুছে ফেলা হয়েছে" }));
      await queryClient.invalidateQueries();
    } catch (err) {
      toast.error(t(errorText(err)));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Container className="divide-y p-0">
      <PageHeader
        title={{ en: "Personal data", bn: "ব্যক্তিগত তথ্য" }}
        help={{
          en: "For a customer's request to see or delete their data. Check first that the request comes from this customer's phone and email.",
          bn: "গ্রাহক নিজের তথ্য দেখতে বা মুছতে চাইলে। আগে নিশ্চিত হোন যে অনুরোধটি এই গ্রাহকের ফোন ও ইমেইল থেকেই এসেছে।",
        }}
        level="h2"
        langSwitch={false}
      />
      {erased ? (
        <Text size="small" lang={lang} className="px-6 py-4 text-ui-fg-subtle">
          {t({
            en: "This customer's data was erased before. Erase the remaining data if the shop has since learned to erase more, or if the developer asks you to.",
            bn: "এই গ্রাহকের তথ্য আগেই মোছা হয়েছে। শপ এখন আগের চেয়ে বেশি জায়গা থেকে তথ্য মুছতে পারে, অথবা ডেভেলপার বললে, বাকি তথ্য মুছুন।",
          })}
        </Text>
      ) : null}
      <div lang={lang} className="flex flex-wrap gap-2 px-6 py-4">
        <Button size="small" variant="secondary" disabled={busy} onClick={download}>
          {t({ en: "Export customer data (JSON)", bn: "গ্রাহকের তথ্য এক্সপোর্ট (JSON)" })}
        </Button>
        <Button size="small" variant="danger" disabled={busy} onClick={erase}>
          {erased
            ? t({ en: "Erase remaining data", bn: "বাকি তথ্য মুছুন" })
            : t({ en: "Erase customer", bn: "গ্রাহকের তথ্য মুছুন" })}
        </Button>
      </div>
    </Container>
  );
};

export const config = defineWidgetConfig({ zone: "customer.details.after" });

export default CustomerPersonalDataWidget;
