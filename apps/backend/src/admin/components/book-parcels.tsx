import { Button, Drawer, Input, Label, Text } from "@medusajs/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";
import { useLang, type Text as Pair } from "../lib/i18n";
import { bookingDestination, courierLabel, DESTINATION_LABELS, type Courier } from "../lib/orders";
import { apiPost, errorText, isRefusal } from "../lib/sdk";
import {
  codText,
  destinationSteps,
  parcelName,
  type Picked,
  type Shipment,
} from "../lib/shipments";
import { CourierAreas } from "./courier-areas";
import { CourierSelect } from "./courier-select";
import { Help } from "./notices";

type Result =
  | { fulfillment_id: string; ok: true; booking: { tracking_number: string } }
  | { fulfillment_id: string; ok: false; message: string; unclear?: true };
/** What came of one parcel. One without an outcome was not started yet, or is being booked now. */
type Outcome =
  | { kind: "booked"; tracking: string }
  /** The courier or the shop said no: not booked now. */
  | { kind: "problem"; why: Pair }
  /** No clear answer: the courier may have the parcel. */
  | { kind: "unclear"; why: Pair };

function Destination({
  courier,
  value,
  onChange,
}: {
  courier: Courier;
  value: Picked;
  onChange: (v: Picked) => void;
}) {
  const { t } = useLang();
  const id = useId();
  const steps = destinationSteps(courier);
  if (steps) {
    return <CourierAreas courier={courier.code} steps={steps} picked={value} onPick={onChange} />;
  }
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      {courier.destination?.map((field) => (
        <div key={field} className="flex flex-col gap-y-1">
          <Label htmlFor={`${id}-${field}`}>
            {t(DESTINATION_LABELS[field] ?? { en: field, bn: field })}
          </Label>
          <Input
            id={`${id}-${field}`}
            size="small"
            value={value[field] ?? ""}
            onChange={(e) => onChange({ ...value, [field]: e.target.value })}
          />
        </div>
      ))}
    </div>
  );
}

/**
 * Books the ticked parcels with one courier (POST /admin/courier-bookings). One request per
 * parcel: a courier can take a minute to answer, and fifty in one request would outlast the
 * connection. So each result shows as it arrives and a lost answer is about one parcel only.
 * When the page or the drawer goes away half way, the server still finishes the parcel it was given and the rest
 * are not started: the list shows which are with a courier, and a parcel is never booked twice.
 */
export function BookParcels({
  parcels,
  couriers,
  onClose,
}: {
  parcels: Shipment[];
  /** The couriers switched on; at least one. */
  couriers: Courier[];
  onClose: () => void;
}) {
  const { lang, t } = useLang();
  const qc = useQueryClient();
  const [code, setCode] = useState(couriers[0]!.code);
  const [places, setPlaces] = useState<Record<string, Picked>>({});
  const [outcomes, setOutcomes] = useState<Record<string, Outcome>>({});
  const courier = couriers.find((c) => c.code === code)!;
  const destinations = new Map(
    parcels.map((p) => [p.id, bookingDestination(courier, places[p.id] ?? {})]),
  );
  const incomplete = [...destinations.values()].filter((d) => d === null).length;

  // The browser's Back button takes the drawer away while it books: nothing more is sent then.
  const shown = useRef(true);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);

  const book = useMutation({
    mutationFn: async () => {
      for (const p of parcels) {
        if (!shown.current) return;
        const outcome = await apiPost<{ results: Result[] }>("/admin/courier-bookings", {
          courier: courier.code,
          sandbox: !!courier.sandbox,
          parcels: [
            {
              order_id: p.order_id,
              fulfillment_id: p.id,
              ...(destinations.get(p.id) && { destination: destinations.get(p.id) }),
            },
          ],
        }).then(
          ({ results: [r] }): Outcome =>
            r!.ok
              ? { kind: "booked", tracking: r!.booking.tracking_number }
              : {
                  kind: r!.unclear ? "unclear" : "problem",
                  why: errorText(new Error(r!.message)),
                },
          (err: unknown): Outcome =>
            isRefusal(err)
              ? { kind: "problem", why: errorText(err) }
              : {
                  kind: "unclear",
                  why: {
                    en: "No answer from the server: the parcel may be booked. Open the order and look before you book it again.",
                    bn: "সার্ভারের উত্তর পাওয়া যায়নি: পার্সেলটি বুক হয়েও থাকতে পারে। আবার বুক করার আগে অর্ডারটি খুলে দেখুন।",
                  },
                },
        );
        setOutcomes((done) => ({ ...done, [p.id]: outcome }));
      }
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["shipments"] });
      qc.invalidateQueries({ queryKey: ["order-queue"] });
      qc.invalidateQueries({ queryKey: ["orders"] });
    },
  });
  const running = book.isPending;
  useEffect(() => {
    if (!running) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [running]);
  const done = Object.values(outcomes);
  const count = (kind: Outcome["kind"]) => done.filter((o) => o.kind === kind).length;
  const [booked, unclear, problems] = [count("booked"), count("unclear"), count("problem")];

  return (
    // Not closed half way: the rest would not be booked and nobody would see it.
    <Drawer open onOpenChange={(open) => !open && !book.isPending && onClose()}>
      <Drawer.Content lang={lang}>
        <Drawer.Header>
          <Drawer.Title>
            {t({
              en: `Book parcels with a courier (${parcels.length})`,
              bn: `কুরিয়ারে পার্সেল বুক করুন (${parcels.length})`,
            })}
          </Drawer.Title>
          <Drawer.Description asChild>
            <div>
              <Help
                en="Each parcel is booked and marked as handed to the courier; the customer gets the tracking details. Tick only parcels that are packed and ready."
                bn="প্রতিটি পার্সেল বুক হবে এবং কুরিয়ারে দেওয়া হয়েছে বলে মার্ক হবে; গ্রাহক ট্র্যাকিং তথ্য পাবেন। যে পার্সেল প্যাক করে পাঠানোর জন্য তৈরি, শুধু সেগুলোতেই টিক দিন।"
              />
            </div>
          </Drawer.Description>
        </Drawer.Header>
        <Drawer.Body className="flex flex-col gap-y-4 overflow-y-auto">
          <CourierSelect
            couriers={couriers}
            value={code}
            disabled={book.isPending || done.length > 0}
            onChange={(next) => {
              setCode(next);
              setPlaces({}); // another courier has other places
            }}
          />
          {courier.sandbox && (
            <Help
              en="This courier is in test mode: no real parcel is booked and the customer is told nothing. The parcel then counts as sent, so use test orders only."
              bn="এই কুরিয়ার টেস্ট মোডে আছে: আসল পার্সেল বুক হয় না, গ্রাহককেও কিছু জানানো হয় না। তবে পার্সেলটি পাঠানো হয়েছে বলে ধরা হয়, তাই শুধু টেস্ট অর্ডারে ব্যবহার করুন।"
            />
          )}
          <ul className="flex flex-col divide-y">
            {parcels.map((p) => {
              const outcome = outcomes[p.id];
              const now = running && p.id === parcels.find((x) => !outcomes[x.id])?.id;
              return (
                <li key={p.id} className="flex flex-col gap-y-2 py-3">
                  <div className="flex flex-wrap justify-between gap-x-3">
                    <Text size="small" weight="plus">
                      {parcelName(p)}
                    </Text>
                    <Text size="small" className="text-ui-fg-subtle">
                      {[p.customer, p.area].filter(Boolean).join(" · ")}
                    </Text>
                  </div>
                  {!courier.sandbox && (
                    <Text size="small" className="text-ui-fg-subtle">
                      {t({ en: "Cash on delivery", bn: "ক্যাশ অন ডেলিভারি" })}: {t(codText(p))}
                    </Text>
                  )}
                  {!!courier.destination?.length && !book.isPending && !done.length && (
                    <Destination
                      courier={courier}
                      value={places[p.id] ?? {}}
                      onChange={(v) => setPlaces({ ...places, [p.id]: v })}
                    />
                  )}
                  {running && !outcome && (
                    <Text size="small" className="text-ui-fg-subtle">
                      {now
                        ? t({ en: "Booking now…", bn: "এখন বুক হচ্ছে…" })
                        : t({ en: "Not started yet", bn: "এখনো শুরু হয়নি" })}
                    </Text>
                  )}
                  {outcome?.kind === "booked" && (
                    <Text size="small" className="text-ui-tag-green-text">
                      {t({
                        en: `Booked: ${outcome.tracking}`,
                        bn: `বুক হয়েছে: ${outcome.tracking}`,
                      })}
                    </Text>
                  )}
                  {outcome?.kind === "unclear" && (
                    <Text size="small" className="text-ui-tag-orange-text">
                      {t({ en: "Not certain", bn: "নিশ্চিত নয়" })}: {t(outcome.why)}
                    </Text>
                  )}
                  {outcome?.kind === "problem" && (
                    <Text size="small" className="text-ui-fg-error">
                      {t({ en: "Problem", bn: "সমস্যা" })}: {t(outcome.why)}
                    </Text>
                  )}
                </li>
              );
            })}
          </ul>
        </Drawer.Body>
        <Drawer.Footer className="flex-wrap">
          {running && (
            <Text size="small" weight="plus" className="w-full">
              {t({
                en: "Booking is running. Keep this page open until it is finished.",
                bn: "বুকিং চলছে। শেষ না হওয়া পর্যন্ত এই পেজ খোলা রাখুন।",
              })}
            </Text>
          )}
          <Text size="small" className="text-ui-fg-subtle" role="status">
            {done.length > 0
              ? t({
                  en: `${booked} booked, ${unclear} not certain, ${problems} with a problem, ${parcels.length - done.length} to go`,
                  bn: `${booked}টি বুক হয়েছে, ${unclear}টি নিশ্চিত নয়, ${problems}টিতে সমস্যা, ${parcels.length - done.length}টি বাকি`,
                })
              : incomplete > 0 &&
                t({
                  en: `Choose the destination of every parcel first (${incomplete} to go).`,
                  bn: `আগে প্রতিটি পার্সেলের ডেলিভারির এলাকা দিন (${incomplete}টি বাকি)।`,
                })}
          </Text>
          <Button size="small" variant="secondary" disabled={book.isPending} onClick={onClose}>
            {t({ en: "Close", bn: "বন্ধ করুন" })}
          </Button>
          {(book.isPending || !done.length) && (
            <Button
              size="small"
              disabled={incomplete > 0}
              isLoading={book.isPending}
              onClick={() => book.mutate()}
            >
              {t({
                en: `Book with ${courierLabel(courier).en}`,
                bn: `${courierLabel(courier).bn}-এ বুক করুন`,
              })}
            </Button>
          )}
        </Drawer.Footer>
      </Drawer.Content>
    </Drawer>
  );
}
