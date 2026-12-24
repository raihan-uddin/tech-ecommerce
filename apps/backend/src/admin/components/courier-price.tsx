import { Button, Drawer, Input, Label, Text } from "@medusajs/ui";
import { useMutation } from "@tanstack/react-query";
import { useId, useState } from "react";
import { useLang } from "../lib/i18n";
import { formatTaka } from "../lib/money";
import type { Courier } from "../lib/orders";
import { apiGet, errorText } from "../lib/sdk";
import { LOOKUPS, type Picked } from "../lib/shipments";
import { CourierAreas } from "./courier-areas";
import { CourierSelect } from "./courier-select";
import { Help } from "./notices";

type Quote = { delivery_fee: number; cod_fee: number | null };

/** A courier's own places and prices (GET /admin/couriers/:code/areas and /quote). Books nothing. */
export function CourierPrice({
  couriers,
  onClose,
}: {
  /** From `lookupCouriers`; at least one. */
  couriers: Courier[];
  onClose: () => void;
}) {
  const { lang, t } = useLang();
  const id = useId();
  const [code, setCode] = useState(couriers[0]!.code);
  const [picked, setPicked] = useState<Picked>({});
  const [cod, setCod] = useState("");
  const [kg, setKg] = useState("");
  const courier = couriers.find((c) => c.code === code)!;
  const lookup = LOOKUPS[code]!;
  const params = lookup.quote(picked, {
    cod: Math.max(0, Math.round(Number(cod) || 0)),
    kg: Math.max(0, Number(kg) || 0),
  });
  const price = useMutation({
    mutationFn: () => apiGet<{ quote: Quote }>(`/admin/couriers/${code}/quote`, params ?? {}),
  });
  const quote = price.data?.quote;

  return (
    <Drawer open onOpenChange={(open) => !open && onClose()}>
      <Drawer.Content lang={lang}>
        <Drawer.Header>
          <Drawer.Title>
            {t({ en: "Courier price and areas", bn: "কুরিয়ারের খরচ ও এলাকা" })}
          </Drawer.Title>
          <Drawer.Description asChild>
            <div>
              <Help
                en="What the courier charges the shop, and the places it delivers to. Nothing is booked here."
                bn="কুরিয়ার দোকানের কাছ থেকে কত নেবে এবং কোথায় ডেলিভারি দেয়। এখানে কিছু বুক হয় না।"
              />
            </div>
          </Drawer.Description>
        </Drawer.Header>
        {/* A price is for the choices it was asked with: any change removes it. */}
        <Drawer.Body className="flex flex-col gap-y-4 overflow-y-auto">
          <CourierSelect
            couriers={couriers}
            value={code}
            onChange={(next) => {
              setCode(next);
              setPicked({});
              price.reset();
            }}
          />
          {courier.actions?.includes("areas") && (
            <CourierAreas
              courier={code}
              steps={lookup.steps}
              picked={picked}
              onPick={(next) => {
                setPicked(next);
                price.reset();
              }}
            />
          )}
          {courier.actions?.includes("quote") && lookup.asks && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-y-1">
                <Label htmlFor={`${id}-cod`}>
                  {t({ en: "Cash to collect (৳)", bn: "যত ক্যাশ নিতে হবে (৳)" })}
                </Label>
                <Input
                  id={`${id}-cod`}
                  size="small"
                  type="number"
                  min={0}
                  value={cod}
                  onChange={(e) => {
                    setCod(e.target.value);
                    price.reset();
                  }}
                />
              </div>
              <div className="flex flex-col gap-y-1">
                <Label htmlFor={`${id}-kg`}>
                  {t({
                    en: "Weight in kg (empty = usual)",
                    bn: "ওজন কেজিতে (ফাঁকা রাখলে সাধারণ ওজন ধরা হবে)",
                  })}
                </Label>
                <Input
                  id={`${id}-kg`}
                  size="small"
                  type="number"
                  min={0}
                  step={0.1}
                  value={kg}
                  onChange={(e) => {
                    setKg(e.target.value);
                    price.reset();
                  }}
                />
              </div>
            </div>
          )}
          <div role="status">
            {quote && (
              <Text size="small" weight="plus">
                {t({ en: "Delivery charge", bn: "ডেলিভারি চার্জ" })}:{" "}
                {formatTaka(quote.delivery_fee)}
                {" · "}
                {t({ en: "Cash collection charge", bn: "ক্যাশ নেওয়ার চার্জ" })}:{" "}
                {quote.cod_fee === null
                  ? t({ en: "not told by the courier", bn: "কুরিয়ার জানায়নি" })
                  : formatTaka(quote.cod_fee)}
              </Text>
            )}
            {price.isError && (
              <Text size="small" className="text-ui-fg-error">
                {t(errorText(price.error))}
              </Text>
            )}
          </div>
        </Drawer.Body>
        <Drawer.Footer>
          <Button size="small" variant="secondary" onClick={onClose}>
            {t({ en: "Close", bn: "বন্ধ করুন" })}
          </Button>
          {courier.actions?.includes("quote") && (
            <Button
              size="small"
              disabled={!params}
              isLoading={price.isPending}
              onClick={() => price.mutate()}
            >
              {t({ en: "Show the price", bn: "খরচ দেখুন" })}
            </Button>
          )}
        </Drawer.Footer>
      </Drawer.Content>
    </Drawer>
  );
}
