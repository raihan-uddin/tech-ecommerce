import { defineWidgetConfig } from "@medusajs/admin-sdk";
import { Button, Checkbox, Container, Input, Label, toast } from "@medusajs/ui";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { PageHeader } from "../components/notices";
import { useLang, type Text as Pair } from "../lib/i18n";
import { usePermissions } from "../lib/permissions";
import { apiPost, errorText } from "../lib/sdk";

type Topic = "reviews" | "alerts";
const TOPICS: { value: Topic; label: Pair }[] = [
  { value: "reviews", label: { en: "Review requests", bn: "রিভিউ চেয়ে পাঠানো ইমেইল" } },
  {
    value: "alerts",
    label: { en: "Price and back-in-stock alerts", bn: "দাম কমা ও স্টকে আসার অ্যালার্ট" },
  },
];

/**
 * Stops review and alert emails for an address (issues 1738, 1718), under the customer list: the
 * person may have no account. `POST /admin/email-opt-outs` checks the role and writes the
 * activity log without the address.
 */
const CustomerStopEmailsWidget = () => {
  const { lang, t } = useLang();
  const { can } = usePermissions();
  const [email, setEmail] = useState("");
  const [topics, setTopics] = useState<Topic[]>(["reviews", "alerts"]);
  const stop = useMutation({
    mutationFn: () => apiPost("/admin/email-opt-outs", { email: email.trim(), topics }),
    onSuccess: () => {
      setEmail("");
      toast.success(t({ en: "These emails are stopped", bn: "এই ইমেইল বন্ধ করা হয়েছে" }));
    },
    onError: (err) => toast.error(t(errorText(err))),
  });
  if (!can("customers.view") || !can("orders.create")) return null;

  return (
    <Container className="divide-y p-0">
      <PageHeader
        title={{ en: "Stop review and alert emails", bn: "রিভিউ ও অ্যালার্ট ইমেইল বন্ধ করুন" }}
        help={{
          en: "For someone who asks the shop to stop these emails. Emails about orders and the account still go out. Only the person can turn them on again, in their account.",
          bn: "কেউ এই ইমেইল বন্ধ করতে বললে এখানে করুন। অর্ডার ও অ্যাকাউন্টের ইমেইল আগের মতোই যাবে। আবার চালু করতে পারবেন শুধু তিনি নিজে, তাঁর অ্যাকাউন্ট থেকে।",
        }}
        level="h2"
        langSwitch={false}
      />
      <form
        lang={lang}
        className="flex flex-col items-start gap-y-3 px-6 py-4"
        onSubmit={(e) => {
          e.preventDefault();
          stop.mutate();
        }}
      >
        <div className="flex w-full max-w-sm flex-col gap-y-1">
          <Label htmlFor="stop_emails_address">
            {t({ en: "Email address", bn: "ইমেইল ঠিকানা" })}
          </Label>
          <Input
            id="stop_emails_address"
            type="email"
            autoComplete="off"
            required
            maxLength={254}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>
        {TOPICS.map(({ value, label }) => (
          <div key={value} className="flex items-center gap-x-2">
            <Checkbox
              id={`stop_emails_${value}`}
              checked={topics.includes(value)}
              onCheckedChange={(on) =>
                setTopics((was) => [...was.filter((x) => x !== value), ...(on ? [value] : [])])
              }
            />
            <Label htmlFor={`stop_emails_${value}`}>{t(label)}</Label>
          </div>
        ))}
        <Button
          type="submit"
          size="small"
          variant="secondary"
          disabled={!email.trim() || !topics.length}
          isLoading={stop.isPending}
        >
          {t({ en: "Stop these emails", bn: "এই ইমেইল বন্ধ করুন" })}
        </Button>
      </form>
    </Container>
  );
};

export const config = defineWidgetConfig({ zone: "customer.list.after" });

export default CustomerStopEmailsWidget;
