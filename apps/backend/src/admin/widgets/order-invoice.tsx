import { defineWidgetConfig } from "@medusajs/admin-sdk";
import type { AdminOrder, DetailWidgetProps } from "@medusajs/framework/types";
import { Button, Container } from "@medusajs/ui";
import { PageHeader } from "../components/notices";
import { useLang } from "../lib/i18n";
import { invoiceUrl } from "../lib/invoice";
import { usePermissions } from "../lib/permissions";

/**
 * Invoice (#345): opens the order's invoice PDF in a new tab, in English or বাংলা, to print or
 * save. The server builds it from the order and the business details in settings.
 */
const OrderInvoiceWidget = ({ data: order }: DetailWidgetProps<AdminOrder>) => {
  const { lang, t } = useLang();
  const { can } = usePermissions();
  if (!can("orders.view")) return null;
  return (
    <Container className="divide-y p-0">
      <PageHeader
        title={{ en: "Invoice", bn: "ইনভয়েস" }}
        help={{
          en: "Opens as a PDF in a new tab. Print it or save it from there.",
          bn: "নতুন ট্যাবে PDF খুলবে। সেখান থেকে প্রিন্ট বা সেভ করুন।",
        }}
        level="h2"
        langSwitch={false}
      />
      <div lang={lang} className="flex flex-wrap gap-2 px-6 py-4">
        <Button size="small" variant="secondary" asChild>
          <a href={invoiceUrl(order.id, "en")} target="_blank" rel="noreferrer">
            {t({ en: "Print invoice (English)", bn: "ইনভয়েস প্রিন্ট করুন (English)" })}
          </a>
        </Button>
        <Button size="small" variant="secondary" asChild>
          <a href={invoiceUrl(order.id, "bn")} target="_blank" rel="noreferrer" lang="bn">
            {t({ en: "Print invoice (বাংলা)", bn: "ইনভয়েস প্রিন্ট করুন (বাংলা)" })}
          </a>
        </Button>
      </div>
    </Container>
  );
};

export const config = defineWidgetConfig({ zone: "order.details.side.after" });

export default OrderInvoiceWidget;
