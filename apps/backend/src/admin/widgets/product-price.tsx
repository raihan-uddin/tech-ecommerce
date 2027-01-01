import { defineWidgetConfig } from "@medusajs/admin-sdk";
import type { AdminProduct, DetailWidgetProps } from "@medusajs/framework/types";
import { Button, Checkbox, Container, Input, Label, Text, toast, usePrompt } from "@medusajs/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { belowMinMargin, lowestAllowedPrice } from "@technova/clients/pricing-guard";
import { MarginReason } from "../components/margin-reason";
import { Help, PageHeader } from "../components/notices";
import { parseTaka } from "../lib/catalogue";
import { useLang } from "../lib/i18n";
import { lowText } from "../lib/margin-guard-text";
import { useMarginRefusal } from "../lib/margin-refusal";
import { formatTaka } from "../lib/money";
import { usePermissions } from "../lib/permissions";
import {
  cardBlocksSave,
  cardRange,
  paidAfterSave,
  regionConflict,
  suggestCard,
} from "../lib/product-price";
import { apiGet, apiPost, errorText, isBelowMargin, isMarginRefusal } from "../lib/sdk";

const LINK = "text-ui-fg-interactive-hover hover:underline";
const FIELDS = "id,title,sku";

type Variant = { id: string; title: string | null; sku: string | null };
/**
 * GET /admin/variants/:id/pricing; cost and the minimum margin only with `cost.view`. The server
 * reads the prices by one rule (lib/shop-price.ts, issue 2311): `amount` is what customers pay.
 */
type Pricing = {
  amount: number | null;
  shop_amount: number | null;
  region_amount: number | null;
  card_amount: number | null;
  call_for_price: boolean;
  cost_amount?: number | null;
  min_margin_pct?: number;
};

/**
 * One variant's line: what customers pay, and (with the rights) a new price + Save. Saved with
 * POST /admin/variants/:id/shop-price (issue 2311): the server checks `catalogue.edit` +
 * `prices.edit`, keeps every other price of the variant, audits it as `price.update`, and price
 * history and price alerts follow from Medusa's `product-variant.updated`.
 */
function VariantLine({
  product,
  variant,
  showTitle,
  canEdit,
}: {
  product: AdminProduct;
  variant: Variant;
  showTitle: boolean;
  canEdit: boolean;
}) {
  const { t } = useLang();
  const qc = useQueryClient();
  const prompt = usePrompt();
  const [text, setText] = useState("");
  const [removeRegion, setRemoveRegion] = useState(true);
  // The card price typed with a new price (null: the suggestion), or removed instead.
  const [cardText, setCardText] = useState<string | null>(null);
  const [removeCard, setRemoveCard] = useState(false);
  const [reason, setReason] = useState("");
  // A new price customers pay (typed, or the region price kept or removed) gets a new suggestion:
  // the card field follows it again (issue 2377).
  const resetCard = () => {
    setCardText(null);
    setRemoveCard(false);
  };
  // Same query (and cache) as the variant's Price info card.
  const infoQ = useQuery({
    queryKey: ["variant-pricing", variant.id],
    queryFn: () => apiGet<{ pricing: Pricing }>(`/admin/variants/${variant.id}/pricing`),
  });
  const info = infoQ.data?.pricing;
  const shop = info?.shop_amount ?? null;
  const region = info?.region_amount ?? null;
  const paid = info?.amount ?? null;
  const amount = parseTaka(text);
  const removeRegionSent = region !== null && removeRegion;
  const card = info?.card_amount ?? null;
  // What customers will pay after the save: the value the server checks the card price against.
  const willPay =
    typeof amount === "number" && amount > 0
      ? paidAfterSave(region, removeRegionSent, amount)
      : null;
  // The current card price no longer fits: the box asks for a new one, saved with the price.
  const cardNeeded = willPay !== null && cardBlocksSave(card, paid, willPay);
  const range = willPay === null ? null : cardRange(willPay);
  const suggested = cardNeeded ? suggestCard(card!, paid, willPay) : null;
  const newCard = cardText === null ? suggested : parseTaka(cardText);
  const cardFits =
    typeof newCard === "number" && range !== null && newCard >= range.min && newCard <= range.max;
  const cardBlocked = cardNeeded && !removeCard && !cardFits;
  const variantPage = `/products/${product.id}/variants/${variant.id}`;

  const save = useMutation({
    // The server builds the prices from the variant as it is at the save, so a save in between
    // is neither rolled back nor deleted. A region price is removed only when this box showed it.
    // With a new card price (or null: removed) when the current one no longer fits: one save,
    // checked together by the server.
    mutationFn: ({ value, why }: { value: number; why?: string }) =>
      apiPost<{ pricing: Pricing }>(`/admin/variants/${variant.id}/shop-price`, {
        amount: value,
        remove_region: removeRegionSent,
        ...(why ? { below_margin_reason: why } : {}),
        ...(cardNeeded ? { card_amount: removeCard ? null : newCard } : {}),
        // What this box showed: refused with 409 if another save changed it meanwhile (#2377).
        ...(info
          ? {
              expected: {
                shop_amount: shop,
                region_amount: region,
                card_amount: card,
                call_for_price: info.call_for_price,
              },
            }
          : {}),
      }),
    onSuccess: (res) => {
      toast.success(t({ en: "Price saved", bn: "দাম সেভ হয়েছে" }));
      setText("");
      setReason("");
      resetCard();
      qc.setQueryData(["variant-pricing", variant.id], res);
      void qc.invalidateQueries({ queryKey: ["products"] });
    },
    // A price below the minimum margin has its own notice (lib/margin-refusal.ts).
    onError: (e) => {
      if (!isMarginRefusal(e)) toast.error(t(errorText(e)));
    },
  });

  const guardOn = typeof info?.cost_amount === "number" && info.min_margin_pct !== undefined;
  const tooLow = guardOn && belowMinMargin(amount, info.cost_amount, info.min_margin_pct);
  // With a minimum margin the server decides, and the Owner goes on with a reason (issue 2435).
  const confirmSave = async () => {
    if (save.isPending || infoQ.isLoading || typeof amount !== "number" || amount <= 0) return;
    if (cardBlocked) return;
    if (tooLow && info!.min_margin_pct === 0) {
      const lowest = lowestAllowedPrice(info!.cost_amount as number, info!.min_margin_pct);
      const ok = await prompt({
        title: t({ en: "Price is too low", bn: "দাম খুব কম" }),
        description: t(lowText(info!.min_margin_pct!, lowest)),
        confirmText: t({ en: "Save anyway", bn: "তবুও সেভ করুন" }),
        cancelText: t({ en: "Go back", bn: "ফিরে যান" }),
      });
      if (!ok) return;
    }
    save.mutate({ value: amount });
  };

  const noPrice = product.status === "published" && paid === null && info?.call_for_price === false;

  return (
    <div className="flex flex-col gap-y-3 px-6 py-4">
      {showTitle && (
        <Text size="small" weight="plus">
          {variant.title ?? "—"}
          {variant.sku && <span className="text-ui-fg-subtle font-normal"> · {variant.sku}</span>}
        </Text>
      )}
      <div className="flex items-baseline justify-between gap-x-4">
        <Text size="small" className="text-ui-fg-subtle">
          {t({ en: "Price now", bn: "এখনকার দাম" })}
        </Text>
        <Text size="large" weight="plus">
          {info?.call_for_price
            ? t({ en: "Call for price", bn: "দাম জানতে কল করুন" })
            : formatTaka(paid)}
        </Text>
      </div>

      {noPrice && (
        <Text size="small" className="text-ui-fg-error">
          {t({
            en: "This product has no price: customers cannot buy it.",
            bn: "এই পণ্যের কোনো দাম নেই: গ্রাহক এটি কিনতে পারবেন না।",
          })}
        </Text>
      )}

      {region !== null && (
        <div className="flex flex-col gap-y-2 rounded-md border border-ui-border-base p-3">
          <Text size="small">
            {!regionConflict(region, shop)
              ? t({
                  en: `This product also has a “Price Bangladesh” of ${formatTaka(region)}. Customers pay that one, so a new price here would not reach them while it stays.`,
                  bn: `এই পণ্যের একটি “Price Bangladesh” দামও আছে: ${formatTaka(region)}। গ্রাহক সেটিই দেন, তাই এটি থাকলে এখানে নতুন দাম গ্রাহকের কাছে পৌঁছাবে না।`,
                })
              : t({
                  en: `This product also has a “Price Bangladesh” of ${formatTaka(region)}, different from the shop price ${formatTaka(shop)}. Customers pay ${formatTaka(region)}.`,
                  bn: `এই পণ্যের একটি “Price Bangladesh” দামও আছে: ${formatTaka(region)}, যা দোকানের দাম ${formatTaka(shop)} থেকে আলাদা। গ্রাহক ${formatTaka(region)} দেন।`,
                })}
          </Text>
          {canEdit && (
            <div className="flex items-center gap-x-2">
              <Checkbox
                id={`remove-region-${variant.id}`}
                checked={removeRegion}
                onCheckedChange={(v) => {
                  setRemoveRegion(v === true);
                  resetCard();
                }}
              />
              <Label htmlFor={`remove-region-${variant.id}`} size="small">
                {t({
                  en: "Remove “Price Bangladesh” when I save (recommended)",
                  bn: "সেভ করার সময় “Price Bangladesh” মুছে দিন (পরামর্শ)",
                })}
              </Label>
            </div>
          )}
        </div>
      )}

      {canEdit && !info?.call_for_price && (
        <div className="flex flex-col gap-y-1">
          <Label htmlFor={`new-price-${variant.id}`} size="small">
            {t({ en: "New price (whole taka)", bn: "নতুন দাম (পূর্ণ টাকা)" })}
          </Label>
          <div className="flex items-start gap-x-2">
            <Input
              id={`new-price-${variant.id}`}
              inputMode="numeric"
              placeholder={shop === null ? "" : String(shop)}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                resetCard();
                save.reset();
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") void confirmSave();
              }}
            />
            <Button
              size="small"
              className="shrink-0"
              disabled={typeof amount !== "number" || amount <= 0 || infoQ.isLoading || cardBlocked}
              isLoading={save.isPending}
              onClick={() => void confirmSave()}
            >
              {t({ en: "Save price", bn: "দাম সেভ করুন" })}
            </Button>
          </div>
          {(amount === undefined || amount === 0) && (
            <Text size="xsmall" className="text-ui-fg-error">
              {t({ en: "Whole taka above 0 only", bn: "শুধু 0-এর বেশি পূর্ণ টাকা লিখুন" })}
            </Text>
          )}
          {tooLow && (
            <Text size="xsmall" className="text-ui-fg-error">
              {t(
                lowText(
                  info!.min_margin_pct!,
                  lowestAllowedPrice(info!.cost_amount as number, info!.min_margin_pct),
                ),
              )}
            </Text>
          )}
          {isBelowMargin(save.error) && typeof amount === "number" && (
            <MarginReason
              id={`margin-reason-${variant.id}`}
              value={reason}
              onChange={setReason}
              onSave={(why) => save.mutate({ value: amount, why })}
            />
          )}
          {cardNeeded && range && (
            <div className="mt-2 flex flex-col gap-y-2 rounded-md border border-ui-border-base p-3">
              <Text size="small">
                {t({
                  en: `The card price ${formatTaka(card)} does not fit the new price. A card price lies between ${formatTaka(range.min)} and ${formatTaka(range.max)}: change it here, and both are saved together.`,
                  bn: `কার্ডে দাম ${formatTaka(card)} নতুন দামের সাথে মেলে না। কার্ডে দাম ${formatTaka(range.min)} থেকে ${formatTaka(range.max)}-এর মধ্যে হয়: এখানে বদলান, দুটো একসাথে সেভ হবে।`,
                })}
              </Text>
              <Label htmlFor={`new-card-${variant.id}`} size="small">
                {t({ en: "New card price (whole taka)", bn: "নতুন কার্ডে দাম (পূর্ণ টাকা)" })}
              </Label>
              <Input
                id={`new-card-${variant.id}`}
                inputMode="numeric"
                disabled={removeCard}
                value={cardText ?? String(suggested)}
                onChange={(e) => setCardText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void confirmSave();
                }}
              />
              {!removeCard && !cardFits && (
                <Text size="xsmall" className="text-ui-fg-error">
                  {t({
                    en: `Whole taka from ${formatTaka(range.min)} to ${formatTaka(range.max)} only`,
                    bn: `শুধু ${formatTaka(range.min)} থেকে ${formatTaka(range.max)}-এর মধ্যে পূর্ণ টাকা`,
                  })}
                </Text>
              )}
              <div className="flex items-center gap-x-2">
                <Checkbox
                  id={`remove-card-${variant.id}`}
                  checked={removeCard}
                  onCheckedChange={(v) => setRemoveCard(v === true)}
                />
                <Label htmlFor={`remove-card-${variant.id}`} size="small">
                  {t({ en: "Remove the card price instead", bn: "বদলে কার্ডে দাম মুছে দিন" })}
                </Label>
              </div>
            </div>
          )}
        </div>
      )}

      {info?.call_for_price && (
        <Text size="small" className="text-ui-fg-subtle">
          {t({
            en: "Call for price is on, so the shop shows no price. To sell at a price, switch it off under Price info on the variant, then type the price here.",
            bn: "“দাম জানতে কল করুন” চালু, তাই দোকানে দাম দেখায় না। দামে বিক্রি করতে ভ্যারিয়েন্টের “দামের তথ্য” থেকে এটি বন্ধ করুন, তারপর এখানে দাম লিখুন।",
          })}
        </Text>
      )}

      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <Text size="small" className="text-ui-fg-subtle">
          {t({ en: "Card price", bn: "কার্ডে দাম" })}: {card === null ? "—" : formatTaka(card)}
          {" · "}
          {t({ en: "Call for price", bn: "দাম জানতে কল করুন" })}:{" "}
          {info?.call_for_price ? t({ en: "on", bn: "চালু" }) : t({ en: "off", bn: "বন্ধ" })}
        </Text>
        <Link to={variantPage} className={`${LINK} txt-small`}>
          {t({
            en: "Change card price or call for price",
            bn: "কার্ডে দাম বা দাম জানতে কল বদলান",
          })}
        </Link>
      </div>
    </div>
  );
}

/**
 * The Price box at the top of every product page (issue 2303): each variant's price in taka and,
 * for roles that may change prices, one field + Save per variant, so nobody needs Medusa's
 * "Edit prices" table. Read-only for roles without the rights; the server enforces them.
 */
const ProductPriceWidget = ({ data: product }: DetailWidgetProps<AdminProduct>) => {
  const { t } = useLang();
  const { can } = usePermissions();
  useMarginRefusal();
  const canRead = can("prices.view");
  // The shop-price save needs both (route-table.ts), as Medusa's own variant price save does.
  const canEdit = can("prices.edit", "catalogue.edit");
  const q = useQuery({
    queryKey: ["product-price", product.id],
    queryFn: () =>
      apiGet<{ variants: Variant[] }>(`/admin/products/${product.id}/variants`, {
        fields: FIELDS,
        limit: 100,
      }),
    enabled: canRead,
  });
  if (!canRead) return null;
  const variants = q.data?.variants ?? [];

  return (
    <Container className="divide-y p-0">
      <PageHeader
        title={{ en: "Price", bn: "দাম" }}
        level="h2"
        help={
          canEdit
            ? {
                en: "What customers pay, in whole taka. Type the new price and press Save price.",
                bn: "গ্রাহক যে দাম দেন, পূর্ণ টাকায়। নতুন দাম লিখে “দাম সেভ করুন” চাপুন।",
              }
            : {
                en: "What customers pay. Your role cannot change prices.",
                bn: "গ্রাহক যে দাম দেন। আপনার রোল দাম বদলাতে পারে না।",
              }
        }
      />
      {q.isError ? (
        <Text className="text-ui-fg-error px-6 py-4">{t(errorText(q.error))}</Text>
      ) : q.isLoading ? null : variants.length === 0 ? (
        <div className="px-6 py-4">
          <Help
            en="This product has no variants yet, so it has no price."
            bn="এই পণ্যের এখনো কোনো ভ্যারিয়েন্ট নেই, তাই দামও নেই।"
          />
        </div>
      ) : (
        variants.map((v) => (
          <VariantLine
            key={v.id}
            product={product}
            variant={v}
            showTitle={variants.length > 1}
            canEdit={canEdit}
          />
        ))
      )}
    </Container>
  );
};

export const config = defineWidgetConfig({ zone: "product.details.before" });

export default ProductPriceWidget;
