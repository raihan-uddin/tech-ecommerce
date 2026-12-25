import { defineWidgetConfig } from "@medusajs/admin-sdk";
import type { AdminPromotion, DetailWidgetProps } from "@medusajs/framework/types";
import { Alert, Container, Heading } from "@medusajs/ui";
import { useQuery } from "@tanstack/react-query";
import { promotionProblem } from "../../lib/promotion-problem";
import { useLang } from "../lib/i18n";
import { apiGet } from "../lib/sdk";

/** On the page of a promotion that was saved with settings that never work (issue 2051). */
const PromotionProblemWidget = ({ data: promotion }: DetailWidgetProps<AdminPromotion>) => {
  const { t, lang } = useLang();
  const regions = useQuery({
    queryKey: ["promotion-shop-currencies"],
    queryFn: () =>
      apiGet<{ regions: { currency_code: string }[] }>("/admin/regions", {
        fields: "currency_code",
      }),
  });
  const currencies = regions.data?.regions.map((r) => r.currency_code) ?? [];
  const problem = promotionProblem(promotion, currencies, true);
  if (!problem) return null;
  return (
    <Container className="flex flex-col gap-y-3 px-6 py-4">
      <Heading level="h2" lang={lang}>
        {t({ en: "This promotion does not work in the shop", bn: "এই প্রমোশনটি শপে কাজ করে না" })}
      </Heading>
      <Alert variant="error" lang={lang}>
        {t(problem)}
      </Alert>
    </Container>
  );
};

export const config = defineWidgetConfig({ zone: "promotion.details.before" });

export default PromotionProblemWidget;
