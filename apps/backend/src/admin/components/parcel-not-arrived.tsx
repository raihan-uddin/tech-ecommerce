import { Button, Input, Label, RadioGroup, Select, Text, toast } from "@medusajs/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { LOCATION_GONE, LOCATION_UNKNOWN } from "../../lib/not-arrived";
import { useLang } from "../lib/i18n";
import { HAPPENED, mayChoose, notArrivedBody, type Happened } from "../lib/not-arrived";
import { usePermissions } from "../lib/permissions";
import { apiGet, apiPost, errorMessage, errorText } from "../lib/sdk";
import { Help } from "./notices";

/**
 * "The parcel came back or is lost" under a parcel that is on its way (issue 1965). The server
 * checks the role, the courier's booking and the stock again. `name` tells the parcels of an
 * order apart.
 */
export function ParcelNotArrived({
  orderId,
  parcelId,
  name,
}: {
  orderId: string;
  parcelId: string;
  name: string | null;
}) {
  const { t, lang } = useLang();
  const { can } = usePermissions();
  const qc = useQueryClient();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [what, setWhat] = useState<Happened | "">("");
  const [note, setNote] = useState("");
  // Asked only when the server says that the parcel's own location was deleted.
  const [location, setLocation] = useState<string | null>(null);
  const locations = useQuery({
    queryKey: ["stock-locations"],
    queryFn: () =>
      apiGet<{ stock_locations: { id: string; name: string }[] }>("/admin/stock-locations", {
        limit: 100,
      }),
    enabled: location !== null,
  });
  const body = notArrivedBody(what, note, location);
  const save = useMutation({
    mutationFn: () =>
      apiPost(`/admin/orders/${orderId}/fulfillments/${parcelId}/not-arrived`, body!),
    onSuccess: () => {
      toast.success(
        t({
          en: "Saved. Pack the order again or cancel it. Call the customer.",
          bn: "সেভ হয়েছে। অর্ডারটি আবার প্যাক করুন বা বাতিল করুন। গ্রাহককে কল করুন।",
        }),
      );
      for (const key of ["order-helper", "orders", "order-packing", "stock-by-location"]) {
        void qc.invalidateQueries({ queryKey: [key] });
      }
    },
    onError: (e) => {
      if ([LOCATION_GONE, LOCATION_UNKNOWN].includes(errorMessage(e))) {
        setLocation("");
        void qc.invalidateQueries({ queryKey: ["stock-locations"] });
      }
      toast.error(t(errorText(e)));
    },
  });
  const button = t({
    en: "The parcel came back or is lost",
    bn: "পার্সেল ফেরত এসেছে বা হারিয়ে গেছে",
  });
  if (!open) {
    return (
      <div>
        <Button
          size="small"
          variant="secondary"
          className="h-auto max-w-full whitespace-normal break-words text-left"
          onClick={() => setOpen(true)}
        >
          {name ? `${button} · ${name}` : button}
        </Button>
      </div>
    );
  }
  const choices = mayChoose(can);
  const asked = t({ en: "What happened to it?", bn: "পার্সেলটির কী হয়েছে?" });
  const place = t({ en: "Stock location", bn: "স্টক লোকেশন" });
  return (
    <form
      lang={lang}
      className="flex flex-col gap-y-3 border-y py-3"
      data-testid="parcel-not-arrived"
      onSubmit={(e) => {
        e.preventDefault();
        if (body && !save.isPending) save.mutate();
      }}
    >
      <Text weight="plus" size="small" className="break-words">
        {name ? `${asked} · ${name}` : asked}
      </Text>
      <RadioGroup
        aria-label={asked}
        value={what}
        onValueChange={(v) => setWhat(v as Happened)}
        disabled={save.isPending}
      >
        {choices.map((c) => (
          <div key={c} className="flex items-start gap-x-2">
            <RadioGroup.Item value={c} id={`${id}-${c}`} />
            <Label size="small" htmlFor={`${id}-${c}`}>
              {t(HAPPENED[c].label)}
            </Label>
          </div>
        ))}
      </RadioGroup>
      {!choices.includes("lost") && (
        <Help
          en="Is it lost? Ask the Owner or the Manager."
          bn="হারিয়ে গেছে? মালিক বা ম্যানেজারকে জানান।"
        />
      )}
      {what && (
        <>
          <Help {...HAPPENED[what].help} />
          <div className="flex flex-col gap-y-1">
            <Label size="small" htmlFor={`${id}-note`}>
              {what === "sellable"
                ? t({ en: "Note (optional)", bn: "নোট (ঐচ্ছিক)" })
                : t({ en: "Reason", bn: "কারণ" })}
            </Label>
            <Input
              id={`${id}-note`}
              size="small"
              maxLength={500}
              value={note}
              disabled={save.isPending}
              onChange={(e) => setNote(e.target.value)}
            />
            <Help
              en="No customer names, phone numbers or addresses: the reason stays in the activity log."
              bn="গ্রাহকের নাম, ফোন নম্বর বা ঠিকানা লিখবেন না: কারণটি অ্যাক্টিভিটি লগে থেকে যায়।"
            />
          </div>
        </>
      )}
      {location !== null && (
        <div className="flex flex-col gap-y-1">
          <Label size="small">{place}</Label>
          <Select
            size="small"
            value={location}
            onValueChange={setLocation}
            disabled={save.isPending}
          >
            <Select.Trigger aria-label={place}>
              <Select.Value />
            </Select.Trigger>
            <Select.Content>
              {(locations.data?.stock_locations ?? []).map((l) => (
                <Select.Item key={l.id} value={l.id}>
                  {l.name}
                </Select.Item>
              ))}
            </Select.Content>
          </Select>
          {locations.isError && <Help {...errorText(locations.error)} />}
        </div>
      )}
      <Help
        en="Then pack the order again or cancel it. No money is recorded or refunded, and the customer gets no email: call them."
        bn="এরপর অর্ডারটি আবার প্যাক করুন বা বাতিল করুন। এতে কোনো টাকা রেকর্ড বা রিফান্ড হয় না। গ্রাহক ইমেইলও পান না: তাঁকে কল করুন।"
      />
      <div className="flex gap-x-2">
        <Button size="small" type="submit" disabled={!body} isLoading={save.isPending}>
          {t({ en: "Save", bn: "সেভ করুন" })}
        </Button>
        <Button
          size="small"
          type="button"
          variant="secondary"
          disabled={save.isPending}
          onClick={() => setOpen(false)}
        >
          {t({ en: "Back", bn: "ফিরে যান" })}
        </Button>
      </div>
    </form>
  );
}
