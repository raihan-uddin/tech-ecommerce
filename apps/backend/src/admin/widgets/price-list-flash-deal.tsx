import { defineWidgetConfig } from "@medusajs/admin-sdk";
import type { AdminPriceList, DetailWidgetProps } from "@medusajs/framework/types";
import { Button, Container, Input, Label, Switch, Text, toast } from "@medusajs/ui";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Help, PageHeader } from "../components/notices";
import { useLang, type Text as Pair } from "../lib/i18n";
import { usePermissions } from "../lib/permissions";
import { apiGet, apiPost, errorText } from "../lib/sdk";

type DealProduct = {
  id: string;
  title: string;
  quantity: number | null;
  claimed: number | null;
  sold_out: boolean;
  cap_blocked: boolean;
};
type FlashDeal = { enabled: boolean; showing: boolean; products: DealProduct[] };
type Response = { flash_deal: FlashDeal; warning?: string };

/** "" = no quantity (null); whole units from 1; anything else is invalid (undefined). */
function parseQuantity(text: string): number | null | undefined {
  const v = text.trim();
  if (!v) return null;
  return /^[1-9]\d{0,5}$/.test(v) ? Number(v) : undefined;
}

/** What the storefront does with this list right now, in words. */
function stateText(list: AdminPriceList, deal: FlashDeal, now: number): Pair {
  if (!deal.enabled) {
    return {
      en: "Off: an ordinary sale. The home page shows no Flash Deals section for it.",
      bn: "বন্ধ: এটি সাধারণ সেল। হোম পেজে এর জন্য ফ্ল্যাশ ডিল অংশ দেখাবে না।",
    };
  }
  if (!list.starts_at || !list.ends_at) {
    return {
      en: "Not shown: the price list has no start or end date.",
      bn: "দেখাচ্ছে না: প্রাইস লিস্টে শুরু বা শেষের তারিখ নেই।",
    };
  }
  if (list.status !== "active") {
    return {
      en: "Not shown: the price list is a draft. Set its status to Active.",
      bn: "দেখাচ্ছে না: প্রাইস লিস্টটি ড্রাফট। স্ট্যাটাস Active করুন।",
    };
  }
  if (new Date(list.ends_at).getTime() <= now) {
    return {
      en: "Ended: the section left the home page at the end time.",
      bn: "শেষ হয়েছে: শেষ সময়ে হোম পেজ থেকে অংশটি সরে গেছে।",
    };
  }
  if (new Date(list.starts_at).getTime() > now) {
    return {
      en: "Scheduled: the section appears on the home page at the start time.",
      bn: "নির্ধারিত: শুরুর সময়ে হোম পেজে অংশটি দেখাবে।",
    };
  }
  return deal.showing
    ? {
        en: "Live: shown on the home page and the deals page until the end time.",
        bn: "চালু: শেষ সময় পর্যন্ত হোম পেজ ও ডিল পেজে দেখাচ্ছে।",
      }
    : {
        en: "Waiting: another flash deal ends sooner and is shown first. This one takes over when it ends.",
        bn: "অপেক্ষায়: আরেকটি ফ্ল্যাশ ডিল আগে শেষ হবে, তাই সেটি আগে দেখাচ্ছে। সেটি শেষ হলে এটি দেখাবে।",
      };
}

/**
 * Flash deal (issue 1073) on a price list's page: mark a Sale list as the shop's flash deal and
 * enter the deal quantity per product for the "claimed" bar. Saved through
 * `POST /admin/price-lists/:id/flash-deal` (`prices.edit`, audited). The deal prices, the dates
 * and the status stay in Medusa's own price list form above.
 */
const PriceListFlashDealWidget = ({ data: list }: DetailWidgetProps<AdminPriceList>) => {
  const { t } = useLang();
  const { can } = usePermissions();
  const path = `/admin/price-lists/${list.id}/flash-deal`;
  const key = ["price-list-flash-deal", list.id, list.updated_at];
  const q = useQuery({
    queryKey: key,
    queryFn: () => apiGet<Response>(path),
    enabled: can("prices.view"),
  });
  const deal = q.data?.flash_deal;
  const [enabled, setEnabled] = useState(false);
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!deal) return;
    setEnabled(deal.enabled);
    setQuantities(
      Object.fromEntries(deal.products.map((p) => [p.id, p.quantity ? String(p.quantity) : ""])),
    );
  }, [deal]);

  const parsed = Object.fromEntries(
    (deal?.products ?? []).map((p) => [p.id, parseQuantity(quantities[p.id] ?? "")]),
  );
  const changed = Object.fromEntries(
    (deal?.products ?? []).flatMap((p) =>
      parsed[p.id] !== undefined && parsed[p.id] !== p.quantity ? [[p.id, parsed[p.id]]] : [],
    ),
  );
  const invalid = Object.values(parsed).some((v) => v === undefined);
  const dirty = !!deal && (enabled !== deal.enabled || Object.keys(changed).length > 0);

  const save = useMutation({
    mutationFn: () =>
      apiPost<Response>(path, {
        ...(enabled !== deal!.enabled ? { flash_deal: enabled } : {}),
        ...(Object.keys(changed).length ? { quantities: changed } : {}),
      }),
    onSuccess: (res) => {
      if (res.warning) {
        toast.warning(
          t({
            en: res.warning,
            bn: "সেভ হয়েছে, কিন্তু সোল্ড-আউট যাচাই চালানো যায়নি। একটু পরে আবার সেভ করুন; ডিলের দাম বদলায়নি।",
          }),
        );
      } else toast.success(t({ en: "Flash deal saved", bn: "ফ্ল্যাশ ডিল সেভ হয়েছে" }));
      void q.refetch();
    },
    onError: (e) => toast.error(t(errorText(e))),
  });

  if (!can("prices.view")) return null;
  const canEdit = can("prices.edit");
  const isSale = list.type === "sale";

  return (
    <Container className="divide-y p-0">
      <PageHeader
        level="h2"
        langSwitch={false}
        title={{ en: "Flash deal", bn: "ফ্ল্যাশ ডিল" }}
        help={{
          en: "Shows this sale on the home page as Flash Deals, with a countdown to the end date. Shoppers pay the prices of this list.",
          bn: "এই সেলটি হোম পেজে ফ্ল্যাশ ডিল হিসেবে দেখায়, শেষ তারিখ পর্যন্ত কাউন্টডাউনসহ। ক্রেতা এই লিস্টের দামেই কেনেন।",
        }}
      />
      {q.isError ? (
        <Text className="text-ui-fg-error px-6 py-4">{t(errorText(q.error))}</Text>
      ) : !deal ? null : !isSale ? (
        <div className="px-6 py-4">
          <Help
            en="Only a Sale price list can be a flash deal. This one is an Override list."
            bn="শুধু Sale প্রাইস লিস্ট ফ্ল্যাশ ডিল হতে পারে। এটি একটি Override লিস্ট।"
          />
        </div>
      ) : (
        <>
          <div className="flex flex-col gap-y-2 px-6 py-4">
            <div className="flex items-center justify-between gap-x-4">
              <div>
                <Label htmlFor="flash_deal">
                  {t({ en: "Show as flash deal", bn: "ফ্ল্যাশ ডিল হিসেবে দেখান" })}
                </Label>
                <Help
                  en="Needs a start date and an end date on this price list, the status Active, and no customer groups (a deal is for every shopper)."
                  bn="এই প্রাইস লিস্টে শুরু ও শেষের তারিখ ও Active স্ট্যাটাস থাকতে হবে, এবং কোনো কাস্টমার গ্রুপ থাকা যাবে না (ডিল সব ক্রেতার জন্য)।"
                />
              </div>
              <Switch
                className="shrink-0"
                id="flash_deal"
                checked={enabled}
                disabled={!canEdit}
                onCheckedChange={setEnabled}
              />
            </div>
            <Text size="small" role="status">
              {t(stateText(list, deal, Date.now()))}
            </Text>
          </div>

          <div className="flex flex-col gap-y-3 px-6 py-4">
            <Help
              en="Deal quantity: how many units you sell at the deal price. The home page shows how much is claimed, counted from real orders since the start date (units returned later still count). When a product's quantity is reached, its deal price stops by itself and the normal price applies; this card keeps those deal prices and puts them back when you raise the quantity (no need to add the product to the list again). A cart opened just before the last unit sold may still complete at the deal price. Leave empty for no limit and no bar. The home page shows the first 100 products of the list."
              bn="ডিলের পরিমাণ: ডিলের দামে কতটি ইউনিট বিক্রি করবেন। হোম পেজ দেখায় কতটা বিক্রি হয়েছে, শুরুর তারিখ থেকে আসল অর্ডার গুনে (পরে ফেরত আসা ইউনিটও গোনা হয়)। কোনো পণ্যের পরিমাণ পূর্ণ হলে তার ডিলের দাম নিজে থেকেই বন্ধ হয় এবং সাধারণ দাম চালু হয়; এই কার্ড সেই ডিলের দাম রেখে দেয় এবং পরিমাণ বাড়ালে ফিরিয়ে আনে (পণ্যটি লিস্টে আবার যোগ করতে হয় না)। শেষ ইউনিট বিক্রির ঠিক আগে খোলা কার্ট তবু ডিলের দামে অর্ডার শেষ করতে পারে। ফাঁকা রাখলে কোনো সীমা নেই, বারও নেই। হোম পেজ লিস্টের প্রথম 100টি পণ্য দেখায়।"
            />
            {deal.products.length === 0 ? (
              <Help
                en="This price list has no products yet. Add prices above first."
                bn="এই প্রাইস লিস্টে এখনো কোনো পণ্য নেই। আগে ওপরে দাম যোগ করুন।"
              />
            ) : (
              deal.products.map((p) => (
                <div key={p.id} className="flex items-center justify-between gap-x-4">
                  <div className="min-w-0">
                    <Label htmlFor={`deal_qty_${p.id}`} className="block truncate">
                      {p.title}
                    </Label>
                    {p.claimed !== null ? (
                      <Text size="xsmall" className="text-ui-fg-subtle">
                        {t({
                          en: `${p.claimed} of ${p.quantity} claimed`,
                          bn: `${p.quantity}টির মধ্যে ${p.claimed}টি বিক্রি হয়েছে`,
                        })}
                      </Text>
                    ) : null}
                    {p.sold_out ? (
                      <Text size="xsmall" className="text-ui-fg-error">
                        {t({
                          en: "Sold out — deal price stopped",
                          bn: "সব বিক্রি হয়েছে — ডিলের দাম বন্ধ",
                        })}
                      </Text>
                    ) : null}
                    {p.cap_blocked && p.quantity !== null ? (
                      <Text size="xsmall" className="text-ui-fg-error">
                        {t({
                          en: "Can't cap: tiered price rules. The deal price does not stop at the quantity.",
                          bn: "সীমা দেওয়া যাচ্ছে না: ধাপভিত্তিক দামের নিয়ম আছে। পরিমাণ পূর্ণ হলেও ডিলের দাম বন্ধ হবে না।",
                        })}
                      </Text>
                    ) : null}
                    {parsed[p.id] === undefined ? (
                      <Text size="xsmall" className="text-ui-fg-error">
                        {t({
                          en: "A whole number from 1, or empty",
                          bn: "1 বা তার বেশি পূর্ণ সংখ্যা, অথবা ফাঁকা",
                        })}
                      </Text>
                    ) : null}
                  </div>
                  <Input
                    id={`deal_qty_${p.id}`}
                    className="w-28 shrink-0"
                    inputMode="numeric"
                    placeholder={t({ en: "No bar", bn: "বার নেই" })}
                    aria-invalid={parsed[p.id] === undefined}
                    value={quantities[p.id] ?? ""}
                    disabled={!canEdit}
                    onChange={(e) => setQuantities({ ...quantities, [p.id]: e.target.value })}
                  />
                </div>
              ))
            )}
          </div>

          {canEdit ? (
            <div className="flex justify-end px-6 py-4">
              <Button
                size="small"
                disabled={!dirty || invalid}
                isLoading={save.isPending}
                onClick={() => save.mutate()}
              >
                {t({ en: "Save", bn: "সেভ করুন" })}
              </Button>
            </div>
          ) : null}
        </>
      )}
    </Container>
  );
};

export const config = defineWidgetConfig({ zone: "price_list.details.after" });

export default PriceListFlashDealWidget;
