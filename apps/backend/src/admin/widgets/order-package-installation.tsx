import { defineWidgetConfig } from "@medusajs/admin-sdk";
import type { AdminOrder, DetailWidgetProps } from "@medusajs/framework/types";
import { Container, Text } from "@medusajs/ui";
import { PageHeader } from "../components/notices";
import { useLang } from "../lib/i18n";
import { packageInstallations } from "../lib/package-installation";
import { usePermissions } from "../lib/permissions";

/**
 * Installation of the order's builder packages (issue 2106): what the customer was told when
 * ordering. Shown only for an order with a package.
 */
const OrderPackageInstallationWidget = ({ data: order }: DetailWidgetProps<AdminOrder>) => {
  const { lang, t } = useLang();
  const { can } = usePermissions();
  const list = packageInstallations(order.items);
  if (!can("orders.view") || !list.length) return null;
  return (
    <Container className="divide-y p-0">
      <PageHeader
        title={{ en: "Installation", bn: "ইনস্টলেশন" }}
        help={{
          en: "Not part of the order total or of the cash the courier collects. This is what the customer was told when ordering. It stays the same when the order is changed later.",
          bn: "এটি অর্ডারের মোট টাকায় ধরা নেই, কুরিয়ার যে ক্যাশ নেবে তাতেও নেই। অর্ডার করার সময় গ্রাহককে যা জানানো হয়েছে, এখানে তা-ই দেখায়। পরে অর্ডার বদলালেও এটি বদলায় না।",
        }}
        level="h2"
        langSwitch={false}
      />
      <ul lang={lang} className="flex flex-col gap-y-3 px-6 py-4">
        {list.map((p) => (
          <li key={p.id} className="flex flex-col">
            <Text size="small" className="text-ui-fg-subtle">
              {t(p.name)}
            </Text>
            <Text size="small" weight="plus">
              {t(p.text)}
            </Text>
          </li>
        ))}
      </ul>
    </Container>
  );
};

export const config = defineWidgetConfig({ zone: "order.details.side.after" });

export default OrderPackageInstallationWidget;
