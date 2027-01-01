import { defineWidgetConfig } from "@medusajs/admin-sdk";
import type { AdminProductVariant, DetailWidgetProps } from "@medusajs/framework/types";
import { Button, Container, Input, Label, Switch, Text, toast, usePrompt } from "@medusajs/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Help, PageHeader } from "../components/notices";
import { parseTaka } from "../lib/catalogue";
import { useLang, type Text as Pair } from "../lib/i18n";
import { lowText } from "../lib/margin-guard-text";
import { useMarginRefusal } from "../lib/margin-refusal";
import { formatTaka } from "../lib/money";
import { belowMinMargin, lowestAllowedPrice } from "@technova/clients/pricing-guard";
import { usePermissions } from "../lib/permissions";
import { apiGet, apiPost, errorText } from "../lib/sdk";

type Pricing = {
  variant_id: string;
  amount: number | null;
  card_amount: number | null;
  call_for_price: boolean;
  price_updated_at: string | null;
  cost_amount?: number | null; // present only for roles with cost.view (server decides)
  margin_pct?: number | null;
  min_margin_pct?: number; // same rule: only with cost.view (#753)
};

function Row({ label, children }: { label: Pair; children: React.ReactNode }) {
  const { t } = useLang();
  return (
    <div className="flex items-center justify-between gap-x-4">
      <Text size="small" className="text-ui-fg-subtle">
        {t(label)}
      </Text>
      <div className="text-right">{children}</div>
    </div>
  );
}

/**
 * Price info for one variant (#300, #301, #285): cash price (edited in Medusa's price editor),
 * card price and call-for-price; cost and margin only when the server sends them (`cost.view`),
 * cost editable only with `cost.edit` (Owner).
 */
const VariantPricingWidget = ({ data: variant }: DetailWidgetProps<AdminProductVariant>) => {
  const { t } = useLang();
  const { can } = usePermissions();
  const qc = useQueryClient();
  const prompt = usePrompt();
  useMarginRefusal();
  const key = ["variant-pricing", variant.id];
  const q = useQuery({
    queryKey: key,
    queryFn: () => apiGet<{ pricing: Pricing }>(`/admin/variants/${variant.id}/pricing`),
    enabled: can("prices.view"),
  });
  const p = q.data?.pricing;
  const [card, setCard] = useState("");
  const [cfp, setCfp] = useState(false);
  const [cost, setCost] = useState("");
  useEffect(() => {
    if (!p) return;
    setCard(p.card_amount === null ? "" : String(p.card_amount));
    setCfp(p.call_for_price);
    setCost(p.cost_amount === null || p.cost_amount === undefined ? "" : String(p.cost_amount));
  }, [p]);

  const done = (msg: Pair) => () => {
    toast.success(t(msg));
    qc.invalidateQueries({ queryKey: key });
  };
  // POST /admin/variants/:id/pricing (#696) answers like GET; switching call for price on also
  // removes the variant's cash price on the server.
  const saveInfo = useMutation({
    mutationFn: () =>
      apiPost<{ pricing: Pricing }>(`/admin/variants/${variant.id}/pricing`, {
        card_amount: parseTaka(card) ?? null,
        call_for_price: cfp,
      }),
    onSuccess: (res) => {
      qc.setQueryData(key, res);
      done({ en: "Price info saved", bn: "দামের তথ্য সেভ হয়েছে" })();
    },
    onError: (e) => toast.error(t(errorText(e))),
  });
  const saveCost = useMutation({
    mutationFn: () =>
      apiPost(`/admin/variants/${variant.id}/cost`, { cost_amount: parseTaka(cost) as number }),
    onSuccess: done({ en: "Cost price saved", bn: "কেনা দাম সেভ হয়েছে" }),
    onError: (e) => toast.error(t(errorText(e))),
  });

  if (!can("prices.view")) return null;
  const canEditPrices = can("prices.edit");
  const cardParsed = parseTaka(card);
  const costParsed = parseTaka(cost);
  const infoChanged = p && (cardParsed !== p.card_amount || cfp !== p.call_for_price);
  const showCost = p && "cost_amount" in p;
  // Margin guard (#753): needs the cost, so roles without `cost.view` get no warning at all (a
  // warning would tell them the price is near cost). The server decides: no cost, no guard.
  const guardOn = !!p && typeof p.cost_amount === "number" && p.min_margin_pct !== undefined;
  const lowest = guardOn ? lowestAllowedPrice(p.cost_amount as number, p.min_margin_pct) : 0;
  const cardTooLow = guardOn && !cfp && belowMinMargin(cardParsed, p.cost_amount, p.min_margin_pct);
  const cashTooLow = guardOn && belowMinMargin(p.amount, p.cost_amount, p.min_margin_pct);
  const low = () => lowText(p?.min_margin_pct ?? 0, lowest);
  // A warning, not a block: the card price is only shown, never charged, and it is at least the
  // cash price, which the server guards (issue 2435).
  const confirmSaveInfo = async () => {
    if (cardTooLow) {
      const ok = await prompt({
        title: t({ en: "Card price is too low", bn: "কার্ডে দাম খুব কম" }),
        description: t(low()),
        confirmText: t({ en: "Save anyway", bn: "তবুও সেভ করুন" }),
        cancelText: t({ en: "Go back", bn: "ফিরে যান" }),
      });
      if (!ok) return;
    }
    saveInfo.mutate();
  };

  return (
    <Container className="divide-y p-0">
      <PageHeader title={{ en: "Price info", bn: "দামের তথ্য" }} level="h2" />
      {q.isError ? (
        <Text className="text-ui-fg-error px-6 py-4">{t(errorText(q.error))}</Text>
      ) : !p ? null : (
        <div className="flex flex-col gap-y-3 px-6 py-4">
          <Row label={{ en: "Cash price", bn: "ক্যাশে দাম" }}>
            <Text size="small">{formatTaka(p.amount)}</Text>
          </Row>
          {canEditPrices ? (
            <>
              <div className="flex flex-col gap-y-1">
                <Label htmlFor="card_amount">{t({ en: "Card price", bn: "কার্ডে দাম" })}</Label>
                <Input
                  id="card_amount"
                  inputMode="numeric"
                  placeholder={t({
                    en: "Empty = no card price",
                    bn: "ফাঁকা রাখলে কার্ডে আলাদা দাম থাকবে না",
                  })}
                  value={card}
                  onChange={(e) => setCard(e.target.value)}
                />
                {cardTooLow && (
                  <Text size="xsmall" className="text-ui-fg-error">
                    {t(low())}
                  </Text>
                )}
                {cardParsed === undefined && (
                  <Text size="xsmall" className="text-ui-fg-error">
                    {t({ en: "Whole taka only", bn: "শুধু পূর্ণ টাকা লিখুন" })}
                  </Text>
                )}
              </div>
              <div className="flex items-center justify-between">
                <div>
                  <Label htmlFor="call_for_price">
                    {t({ en: "Call for price", bn: "দাম জানতে কল করুন" })}
                  </Label>
                  <Help
                    en="Hides the price and Add to cart; shoppers call you. Switching it on removes all prices of this variant, also special prices. Type the normal price again later in the box “Price” on the product's page."
                    bn='দাম ও "কার্টে যোগ করুন" বাটন লুকানো থাকবে; গ্রাহক আপনাকে কল করবেন। চালু করলে এই ভ্যারিয়েন্টের সব দাম মুছে যাবে, বিশেষ দামও। পরে পণ্যের পেজের “দাম” বক্সে সাধারণ দাম আবার লিখুন।'
                  />
                </div>
                <Switch
                  className="shrink-0"
                  id="call_for_price"
                  checked={cfp}
                  onCheckedChange={setCfp}
                />
              </div>
              <div className="flex justify-end">
                <Button
                  size="small"
                  disabled={!infoChanged || cardParsed === undefined}
                  isLoading={saveInfo.isPending}
                  onClick={() => void confirmSaveInfo()}
                >
                  {t({ en: "Save price info", bn: "দামের তথ্য সেভ করুন" })}
                </Button>
              </div>
            </>
          ) : (
            <>
              <Row label={{ en: "Card price", bn: "কার্ডে দাম" }}>
                <Text size="small">{formatTaka(p.card_amount)}</Text>
              </Row>
              <Row label={{ en: "Call for price", bn: "দাম জানতে কল করুন" }}>
                <Text size="small">
                  {p.call_for_price ? t({ en: "Yes", bn: "হ্যাঁ" }) : t({ en: "No", bn: "না" })}
                </Text>
              </Row>
            </>
          )}
          {showCost && (
            <div className="flex flex-col gap-y-3 border-t pt-3">
              {can("cost.edit") ? (
                <div className="flex items-end gap-x-2">
                  <div className="flex flex-1 flex-col gap-y-1">
                    <Label htmlFor="cost_amount">{t({ en: "Cost price", bn: "কেনা দাম" })}</Label>
                    <Input
                      id="cost_amount"
                      inputMode="numeric"
                      value={cost}
                      onChange={(e) => setCost(e.target.value)}
                    />
                  </div>
                  <Button
                    size="small"
                    variant="secondary"
                    disabled={typeof costParsed !== "number" || costParsed === p.cost_amount}
                    isLoading={saveCost.isPending}
                    onClick={() => saveCost.mutate()}
                  >
                    {t({ en: "Save cost", bn: "কেনা দাম সেভ করুন" })}
                  </Button>
                </div>
              ) : (
                <Row label={{ en: "Cost price", bn: "কেনা দাম" }}>
                  <Text size="small">{formatTaka(p.cost_amount)}</Text>
                </Row>
              )}
              <Row label={{ en: "Margin", bn: "মার্জিন" }}>
                <Text size="small">{p.margin_pct === null ? "—" : `${p.margin_pct}%`}</Text>
              </Row>
              {cashTooLow && (
                <Text size="xsmall" className="text-ui-fg-error">
                  {t({ en: "Cash price: ", bn: "ক্যাশে দাম: " })}
                  {t(low())}
                </Text>
              )}
              <Help
                en="Only roles allowed to see cost price see this part."
                bn="কেনা দাম দেখার অনুমতি আছে এমন রোল শুধু এই অংশ দেখতে পায়।"
              />
            </div>
          )}
        </div>
      )}
    </Container>
  );
};

export const config = defineWidgetConfig({ zone: "product_variant.details.side.after" });

export default VariantPricingWidget;
