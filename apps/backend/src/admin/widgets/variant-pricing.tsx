import { defineWidgetConfig } from "@medusajs/admin-sdk";
import type { AdminProductVariant, DetailWidgetProps } from "@medusajs/framework/types";
import { Button, Container, Heading, Input, Label, Switch, Text, toast } from "@medusajs/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Help } from "../components/notices";
import { parseTaka } from "../lib/catalogue";
import { formatTaka } from "../lib/money";
import { usePermissions } from "../lib/permissions";
import { apiGet, apiPost, errorMessage } from "../lib/sdk";

type Pricing = {
  variant_id: string;
  amount: number | null;
  card_amount: number | null;
  call_for_price: boolean;
  price_updated_at: string | null;
  cost_amount?: number | null; // present only for roles with cost.view (server decides)
  margin_pct?: number | null;
};

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-x-4">
      <Text size="small" className="text-ui-fg-subtle">
        {label}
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
  const { can } = usePermissions();
  const qc = useQueryClient();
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

  const done = (msg: string) => () => {
    toast.success(msg);
    qc.invalidateQueries({ queryKey: key });
  };
  const saveInfo = useMutation({
    mutationFn: () =>
      apiPost(`/admin/variants/${variant.id}/pricing`, {
        card_amount: parseTaka(card) ?? null,
        call_for_price: cfp,
      }),
    onSuccess: done("Price info saved"),
    onError: (e) => toast.error(errorMessage(e)),
  });
  const saveCost = useMutation({
    mutationFn: () =>
      apiPost(`/admin/variants/${variant.id}/cost`, { cost_amount: parseTaka(cost) as number }),
    onSuccess: done("Cost price saved"),
    onError: (e) => toast.error(errorMessage(e)),
  });

  if (!can("prices.view")) return null;
  const canEditPrices = can("prices.edit");
  const cardParsed = parseTaka(card);
  const costParsed = parseTaka(cost);
  const infoChanged = p && (cardParsed !== p.card_amount || cfp !== p.call_for_price);
  const showCost = p && "cost_amount" in p;

  return (
    <Container className="divide-y p-0">
      <div className="px-6 py-4">
        <Heading level="h2">Price info · দামের তথ্য</Heading>
      </div>
      {q.isError ? (
        <Text className="text-ui-fg-error px-6 py-4">{errorMessage(q.error)}</Text>
      ) : !p ? null : (
        <div className="flex flex-col gap-y-3 px-6 py-4">
          <Row label="Cash price · নগদ দাম">
            <Text size="small">{formatTaka(p.amount)}</Text>
          </Row>
          {canEditPrices ? (
            <>
              <div className="flex flex-col gap-y-1">
                <Label htmlFor="card_amount">Card price · কার্ডে দাম</Label>
                <Input
                  id="card_amount"
                  inputMode="numeric"
                  placeholder="Empty = no card price"
                  value={card}
                  onChange={(e) => setCard(e.target.value)}
                />
                {cardParsed === undefined && (
                  <Text size="xsmall" className="text-ui-fg-error">
                    Whole taka only
                  </Text>
                )}
              </div>
              <div className="flex items-center justify-between">
                <div>
                  <Label htmlFor="call_for_price">Call for price</Label>
                  <Help
                    en="Hides the price and Add to cart; shoppers call you."
                    bn="দাম ও কার্টে যোগ বোতাম লুকায়; ক্রেতা ফোন করবেন।"
                  />
                </div>
                <Switch id="call_for_price" checked={cfp} onCheckedChange={setCfp} />
              </div>
              <div className="flex justify-end">
                <Button
                  size="small"
                  disabled={!infoChanged || cardParsed === undefined}
                  isLoading={saveInfo.isPending}
                  onClick={() => saveInfo.mutate()}
                >
                  Save price info
                </Button>
              </div>
            </>
          ) : (
            <>
              <Row label="Card price · কার্ডে দাম">
                <Text size="small">{formatTaka(p.card_amount)}</Text>
              </Row>
              <Row label="Call for price">
                <Text size="small">{p.call_for_price ? "Yes" : "No"}</Text>
              </Row>
            </>
          )}
          {showCost && (
            <div className="flex flex-col gap-y-3 border-t pt-3">
              {can("cost.edit") ? (
                <div className="flex items-end gap-x-2">
                  <div className="flex flex-1 flex-col gap-y-1">
                    <Label htmlFor="cost_amount">Cost price · ক্রয়মূল্য</Label>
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
                    Save cost
                  </Button>
                </div>
              ) : (
                <Row label="Cost price · ক্রয়মূল্য">
                  <Text size="small">{formatTaka(p.cost_amount)}</Text>
                </Row>
              )}
              <Row label="Margin · মার্জিন">
                <Text size="small">{p.margin_pct === null ? "—" : `${p.margin_pct}%`}</Text>
              </Row>
              <Help
                en="Only roles allowed to see cost price see this part."
                bn="শুধু অনুমতিপ্রাপ্ত ভূমিকাগুলো এই অংশ দেখতে পায়।"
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
