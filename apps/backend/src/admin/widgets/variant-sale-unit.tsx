import { defineWidgetConfig } from "@medusajs/admin-sdk";
import type { AdminProductVariant, DetailWidgetProps } from "@medusajs/framework/types";
import { Button, Container, Input, Label, RadioGroup, Text, toast } from "@medusajs/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Help, PageHeader } from "../components/notices";
import { useLang } from "../lib/i18n";
import { usePermissions } from "../lib/permissions";
import { apiGet, apiPost, errorText } from "../lib/sdk";

type SoldBy = "metre" | "piece";
type SaleUnit = {
  sold_by: SoldBy;
  metre_min: number;
  metre_step: number;
  set_on_variant: boolean;
};

/** Whole metres, 1 to 999 (the server checks the same); undefined when it is not that. */
function parseMetres(text: string): number | undefined {
  const n = Number(text.trim());
  return /^\d+$/.test(text.trim()) && n >= 1 && n <= 999 ? n : undefined;
}

/**
 * "Sold by" for one variant (issue 840): by the metre (the price is per metre; the shopper
 * enters a length, from a minimum upwards in steps) or as one piece (a box or coil). Saved with
 * `catalogue.edit` and `prices.edit` through POST /admin/variants/:id/sale-unit, audited, live on
 * the website at
 * once. A cable sold both ways has two variants, one of each.
 */
const VariantSaleUnitWidget = ({ data: variant }: DetailWidgetProps<AdminProductVariant>) => {
  const { t } = useLang();
  const { can } = usePermissions();
  const qc = useQueryClient();
  const key = ["variant-sale-unit", variant.id];
  const q = useQuery({
    queryKey: key,
    queryFn: () => apiGet<{ sale_unit: SaleUnit }>(`/admin/variants/${variant.id}/sale-unit`),
    enabled: can("catalogue.view"),
  });
  const u = q.data?.sale_unit;
  const [soldBy, setSoldBy] = useState<SoldBy>("piece");
  const [min, setMin] = useState("1");
  const [step, setStep] = useState("1");
  useEffect(() => {
    if (!u) return;
    setSoldBy(u.sold_by);
    setMin(String(u.metre_min));
    setStep(String(u.metre_step));
  }, [u]);

  const minParsed = parseMetres(min);
  const stepParsed = parseMetres(step);
  const save = useMutation({
    mutationFn: () =>
      apiPost<{ sale_unit: SaleUnit }>(`/admin/variants/${variant.id}/sale-unit`, {
        sold_by: soldBy,
        metre_min: minParsed,
        metre_step: stepParsed,
      }),
    onSuccess: (res) => {
      qc.setQueryData(key, res);
      toast.success(t({ en: "Saved", bn: "সেভ হয়েছে" }));
    },
    onError: (e) => toast.error(t(errorText(e))),
  });

  if (!can("catalogue.view")) return null;
  const canEdit = can("catalogue.edit") && can("prices.edit");
  const valid = minParsed !== undefined && stepParsed !== undefined;
  // A variant that still follows its product can be saved as it is, to pin the setting.
  const changed =
    u &&
    (!u.set_on_variant ||
      soldBy !== u.sold_by ||
      minParsed !== u.metre_min ||
      stepParsed !== u.metre_step);

  return (
    <Container className="divide-y p-0">
      <PageHeader title={{ en: "Sold by", bn: "যেভাবে বিক্রি হয়" }} level="h2" />
      {q.isError ? (
        <Text className="text-ui-fg-error px-6 py-4">{t(errorText(q.error))}</Text>
      ) : !u ? null : (
        <div className="flex flex-col gap-y-3 px-6 py-4">
          <RadioGroup
            value={soldBy}
            onValueChange={(v) => setSoldBy(v as SoldBy)}
            disabled={!canEdit}
            aria-label={t({ en: "Sold by", bn: "যেভাবে বিক্রি হয়" })}
          >
            <div className="flex items-center gap-x-2">
              <RadioGroup.Item value="piece" id="sold_by_piece" />
              <Label htmlFor="sold_by_piece">
                {t({ en: "Piece (also a box or coil)", bn: "পিস (বক্স বা কয়েলও)" })}
              </Label>
            </div>
            <div className="flex items-center gap-x-2">
              <RadioGroup.Item value="metre" id="sold_by_metre" />
              <Label htmlFor="sold_by_metre">{t({ en: "Metre", bn: "মিটার" })}</Label>
            </div>
          </RadioGroup>
          {soldBy === "metre" ? (
            <>
              <div className="flex gap-x-3">
                <div className="flex flex-1 flex-col gap-y-1">
                  <Label htmlFor="metre_min">
                    {t({ en: "Minimum (metres)", bn: "সর্বনিম্ন (মিটার)" })}
                  </Label>
                  <Input
                    id="metre_min"
                    inputMode="numeric"
                    value={min}
                    disabled={!canEdit}
                    onChange={(e) => setMin(e.target.value)}
                  />
                </div>
                <div className="flex flex-1 flex-col gap-y-1">
                  <Label htmlFor="metre_step">
                    {t({ en: "Step (metres)", bn: "ধাপ (মিটার)" })}
                  </Label>
                  <Input
                    id="metre_step"
                    inputMode="numeric"
                    value={step}
                    disabled={!canEdit}
                    onChange={(e) => setStep(e.target.value)}
                  />
                </div>
              </div>
              {!valid && (
                <Text size="xsmall" className="text-ui-fg-error">
                  {t({ en: "Whole metres, 1 to 999", bn: "পূর্ণ মিটার লিখুন, 1 থেকে 999" })}
                </Text>
              )}
              <Help
                en="The variant's price is the price of one metre. The shopper enters a length: the minimum, then more in steps (minimum 5, step 5: 5, 10, 15 m). The website says the cable ships as one continuous piece."
                bn="ভ্যারিয়েন্টের দাম এক মিটারের দাম। গ্রাহক দৈর্ঘ্য লেখেন: সর্বনিম্ন থেকে শুরু, তারপর ধাপে ধাপে (সর্বনিম্ন 5, ধাপ 5 হলে: 5, 10, 15 মিটার)। ওয়েবসাইটে লেখা থাকে ক্যাবল একটি অখণ্ড টুকরা হিসেবে পাঠানো হয়।"
              />
            </>
          ) : (
            <Help
              en="The variant's price is the price of one piece: a whole box or coil (for example 305 m) is one piece. To sell the same cable by the metre too, add a second variant and set it to Metre."
              bn="ভ্যারিয়েন্টের দাম এক পিসের দাম: পুরো বক্স বা কয়েল (যেমন 305 মিটার) এক পিস। একই ক্যাবল মিটার হিসেবেও বিক্রি করতে আরেকটি ভ্যারিয়েন্ট যোগ করে সেটিকে মিটার করুন।"
            />
          )}
          {!u.set_on_variant && (
            <Help
              en="Not set here yet: this follows the product's imported setting. Save to set it on this variant."
              bn="এখানে এখনো সেট করা হয়নি: পণ্যের ইমপোর্ট করা সেটিং অনুযায়ী চলছে। এই ভ্যারিয়েন্টে সেট করতে সেভ করুন।"
            />
          )}
          {canEdit && (
            <div className="flex justify-end">
              <Button
                size="small"
                disabled={!changed || !valid}
                isLoading={save.isPending}
                onClick={() => save.mutate()}
              >
                {t({ en: "Save", bn: "সেভ করুন" })}
              </Button>
            </div>
          )}
        </div>
      )}
    </Container>
  );
};

export const config = defineWidgetConfig({ zone: "product_variant.details.side.after" });

export default VariantSaleUnitWidget;
