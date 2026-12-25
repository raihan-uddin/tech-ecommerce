import { defineWidgetConfig } from "@medusajs/admin-sdk";
import type { AdminPromotion, DetailWidgetProps } from "@medusajs/framework/types";
import { Alert, Container, Heading } from "@medusajs/ui";
import { useQuery } from "@tanstack/react-query";
import {
  DELIVERY_PROMOTION_FIELDS,
  type DeliveryPromotion,
  clashText,
  clashWith,
  reducesDelivery,
} from "../../lib/delivery-clash";
import { promotionProblem } from "../../lib/promotion-problem";
import { shortDate } from "../lib/dates";
import { useLang } from "../lib/i18n";
import { apiGet } from "../lib/sdk";

/**
 * On the page of a promotion that was saved with settings that never work (issue 2051), or that is
 * active together with another one on the delivery charge (issue 2073).
 */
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
  const others = useQuery({
    // Read again after a change of this promotion.
    queryKey: ["promotions-on-delivery", promotion.id, promotion.updated_at],
    enabled: reducesDelivery(promotion as DeliveryPromotion),
    queryFn: () =>
      apiGet<{ promotions: DeliveryPromotion[] }>("/admin/promotions", {
        fields: DELIVERY_PROMOTION_FIELDS.join(","),
        order: "-created_at",
        limit: 1000,
      }),
  });
  const problem = promotionProblem(promotion, currencies, true);
  const other = clashWith(promotion as DeliveryPromotion, others.data?.promotions ?? []);
  if (!problem && !other) return null;
  const { title, text } = problem
    ? {
        title: {
          en: "This promotion does not work in the shop",
          bn: "এই প্রমোশনটি শপে কাজ করে না",
        },
        text: problem,
      }
    : clashText(promotion as DeliveryPromotion, other!, shortDate);
  return (
    <Container className="flex flex-col gap-y-3 px-6 py-4">
      <Heading level="h2" lang={lang}>
        {t(title)}
      </Heading>
      <Alert variant="error" lang={lang}>
        {t(text)}
      </Alert>
    </Container>
  );
};

export const config = defineWidgetConfig({ zone: "promotion.details.before" });

export default PromotionProblemWidget;
