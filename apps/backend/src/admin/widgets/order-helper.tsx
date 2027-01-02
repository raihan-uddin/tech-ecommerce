import { defineWidgetConfig } from "@medusajs/admin-sdk";
import type { AdminOrder, DetailWidgetProps } from "@medusajs/framework/types";
import {
  Checkbox,
  Badge,
  Button,
  Container,
  Input,
  Label,
  Select,
  Switch,
  Text,
  Textarea,
  toast,
  usePrompt,
} from "@medusajs/ui";
import { withoutPaymentFee } from "@technova/clients/payment-fee";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { missingLocks } from "../../lib/missing-locks";
import { orderInstallations, type OrderInstallation } from "../../lib/order-installation";
import { Help, PageHeader } from "../components/notices";
import { ParcelEvents } from "../components/parcel-events";
import { shortDate } from "../lib/dates";
import { useLang, type Text as Pair } from "../lib/i18n";
import { notArrivedOf } from "../../lib/not-arrived";
import { ParcelNotArrived } from "../components/parcel-not-arrived";
import { NOT_ARRIVED } from "../lib/not-arrived";
import { NO_CUSTOMER_DETAILS, takaTyped } from "../lib/cod-cash";
import { formatTaka, formatTakaExact } from "../lib/money";
import { installationText } from "../lib/order-installation";
import {
  bookingDestination,
  callBy,
  cancellableWith,
  cashChange,
  type CashChange,
  cashToRecord,
  codCallBody,
  COD_OUTCOMES,
  codCalls,
  codStatus,
  courierLabel,
  courierName,
  courierStatus,
  courierToSave,
  defaultCourier,
  DESTINATION_LABELS,
  customerCancel,
  customerNote,
  dhakaToday,
  etaText,
  hiddenCoreLabels,
  isCodOrder,
  isPickupOrder,
  isShowroomOrder,
  milestones,
  orderCardKey,
  OTHER_COURIER,
  OWN_DELIVERY,
  OWN_DELIVERY_NAME,
  ownCarrier,
  ownDeliveryBody,
  earlierParcel,
  pendingBooking,
  pickupReady,
  safeTrackingHref,
  sandboxNumber,
  shipmentBody,
  STAFF_NOTE_MAX,
  staffNotes,
  stockShort,
  timelineClosed,
  trackingNumberError,
  trackingUrlError,
  waitingForCourier,
  withPickupReady,
  type CodOutcome,
  type Courier,
  type Fulfillment,
  type Metadata,
  type Advance,
  type OpenCash,
  type Payment,
} from "../lib/orders";
import { parcelCashText, uncollectedText, type ParcelCash } from "../lib/parcel-cash";
import type { PackingLocations } from "../lib/packing";
import { usePermissions } from "../lib/permissions";
import { apiGet, apiPost, errorText, isRefusal } from "../lib/sdk";

type OrderView = {
  id: string;
  metadata: Metadata;
  /** What came in beyond the total, in taka (server: lib/order-paid.ts). */
  paid_too_much?: number;
  fulfillments?: Fulfillment[];
  shipping_methods?: { shipping_option_id?: string | null }[];
  payment_collections?: {
    payment_sessions?: { provider_id: string }[];
    payments?: Payment[];
  }[];
};
type Loaded = {
  packing: Pick<PackingLocations, "takes_reserved" | "without_stock">;
  order: OrderView;
  pickup: boolean;
  cod: boolean;
  showroom: boolean;
  /** Payments whose refund staff send from the gateway's merchant panel. */
  refundsByHand: { gateway: string; reference: string }[];
  /** Online money the order does not count, in taka. */
  unsettled: number;
  /** The checkout did not finish it: no payment record (issue 1976). */
  unfinished: boolean;
  me: string;
};

const FIELDS =
  "id,metadata,*fulfillments,*fulfillments.items,*fulfillments.labels,*shipping_methods,*payment_collections.payment_sessions,*payment_collections.payments,*payment_collections.payments.captures,*payment_collections.payments.payment_session";

async function load(id: string): Promise<Loaded> {
  const [{ order }, { payments: refundsByHand, unsettled }, { unfinished }, { user }, packing] =
    await Promise.all([
      apiGet<{ order: OrderView }>(`/admin/orders/${id}`, { fields: FIELDS }),
      apiGet<{ payments: Loaded["refundsByHand"]; unsettled: number }>(
        `/admin/orders/${id}/refunds-by-hand`,
      ),
      apiGet<{ unfinished: boolean }>(`/admin/orders/${id}/unfinished`),
      apiGet<{ user: { email: string } }>("/admin/users/me"),
      apiGet<Loaded["packing"]>(`/admin/orders/${id}/packing-locations`),
    ]);
  const optionIds = (order.shipping_methods ?? [])
    .map((m) => m.shipping_option_id)
    .filter((x): x is string => !!x);
  const codes = await Promise.all(
    optionIds.map((o) =>
      apiGet<{ shipping_option: { type?: { code?: string } } }>(`/admin/shipping-options/${o}`)
        .then((r) => r.shipping_option.type?.code)
        .catch(() => undefined),
    ),
  );
  const providers = (order.payment_collections ?? []).flatMap((c) =>
    (c.payment_sessions ?? []).map((s) => s.provider_id),
  );
  return {
    order,
    pickup: isPickupOrder(codes),
    cod: isCodOrder(providers),
    showroom: isShowroomOrder(providers),
    refundsByHand,
    packing,
    unsettled,
    unfinished,
    me: user.email,
  };
}

function useSaveMetadata(orderId: string, okMessage: Pair) {
  const { t } = useLang();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (metadata: Record<string, unknown>) =>
      apiPost(`/admin/orders/${orderId}`, { metadata }),
    onSuccess: () => {
      toast.success(t(okMessage));
      qc.invalidateQueries({ queryKey: ["orders"] });
    },
    onError: (e) => toast.error(t(errorText(e))),
  });
}

function CodCallSection({ data, canEdit }: { data: Loaded; canEdit: boolean }) {
  const { lang, t } = useLang();
  const { order } = data;
  const [outcome, setOutcome] = useState<CodOutcome | null>(null);
  const [note, setNote] = useState("");
  const body = codCallBody(outcome, note);
  const qc = useQueryClient();
  const save = useMutation({
    // The server appends the call with the staff member and time (#701), under a lock per order.
    mutationFn: () => apiPost(`/admin/orders/${order.id}/cod-call`, body!),
    onSuccess: () => {
      toast.success(t({ en: "Call saved", bn: "কলের তথ্য সেভ হয়েছে" }));
      setOutcome(null);
      setNote("");
      qc.invalidateQueries({ queryKey: orderCardKey(order.id, "helper") });
    },
    onError: (e) => toast.error(t(errorText(e))),
  });
  const calls = codCalls(order.metadata);
  const status = codStatus(order.metadata);
  return (
    <div lang={lang} className="flex flex-col gap-y-3 px-6 py-4">
      <div className="flex items-center justify-between">
        <Text weight="plus">
          {t({ en: "COD confirmation call", bn: "ক্যাশ অন ডেলিভারি কনফার্মেশন কল" })}
        </Text>
        {status ? (
          <Badge size="2xsmall" color={COD_OUTCOMES[status].color}>
            {t(COD_OUTCOMES[status].label)}
          </Badge>
        ) : (
          <Badge size="2xsmall" color="orange">
            {t({ en: "Not called yet", bn: "এখনো কল করা হয়নি" })}
          </Badge>
        )}
      </div>
      <Help
        en="Phone the customer before shipping a Cash on Delivery order."
        bn="ক্যাশ অন ডেলিভারি অর্ডার পাঠানোর আগে গ্রাহককে ফোন করুন।"
      />
      {calls.length > 0 && (
        <ul className="flex flex-col gap-y-1">
          {calls.map((c, i) => (
            <li key={i}>
              <Text size="xsmall" className="text-ui-fg-subtle">
                {shortDate(c.at, lang)} · {callBy(c)} ·{" "}
                {COD_OUTCOMES[c.outcome] ? t(COD_OUTCOMES[c.outcome].label) : c.outcome}
              </Text>
              {c.note && <Text size="small">{c.note}</Text>}
            </li>
          ))}
        </ul>
      )}
      {canEdit && (
        <div className="flex flex-col gap-y-2">
          <Select value={outcome ?? ""} onValueChange={(v) => setOutcome(v as CodOutcome)}>
            <Select.Trigger aria-label={t({ en: "Call result", bn: "কলের ফলাফল" })}>
              <Select.Value placeholder={t({ en: "Choose a result…", bn: "ফলাফল বেছে নিন…" })} />
            </Select.Trigger>
            <Select.Content>
              {(Object.keys(COD_OUTCOMES) as CodOutcome[]).map((k) => (
                <Select.Item key={k} value={k}>
                  {t(COD_OUTCOMES[k].label)}
                </Select.Item>
              ))}
            </Select.Content>
          </Select>
          <Textarea
            aria-label={t({ en: "Call note", bn: "কলের নোট" })}
            rows={2}
            placeholder={t({
              en: "Note (only staff see this)",
              bn: "নোট (শুধু স্টাফরা দেখতে পাবেন)",
            })}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <div className="flex justify-end">
            <Button
              size="small"
              disabled={!body}
              isLoading={save.isPending}
              onClick={() => save.mutate()}
            >
              {t({ en: "Save call", bn: "কল সেভ করুন" })}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function StaffNotesSection({ data, canEdit }: { data: Loaded; canEdit: boolean }) {
  const { lang, t } = useLang();
  const { order } = data;
  const [text, setText] = useState("");
  const qc = useQueryClient();
  const save = useMutation({
    // The server appends the note with the staff member and time (#755), under a lock per order.
    mutationFn: () => apiPost(`/admin/orders/${order.id}/notes`, { text: text.trim() }),
    onSuccess: () => {
      toast.success(t({ en: "Note saved", bn: "নোট সেভ হয়েছে" }));
      setText("");
      qc.invalidateQueries({ queryKey: orderCardKey(order.id, "helper") });
    },
    onError: (e) => toast.error(t(errorText(e))),
  });
  const notes = staffNotes(order.metadata);
  if (!canEdit && notes.length === 0) return null;
  return (
    <div lang={lang} className="flex flex-col gap-y-3 px-6 py-4">
      <Text weight="plus">{t({ en: "Internal notes", bn: "অভ্যন্তরীণ নোট" })}</Text>
      <Help
        en="Only staff see these notes. They cannot be edited or removed."
        bn="এই নোট শুধু স্টাফরা দেখতে পান। নোট বদলানো বা মোছা যায় না।"
      />
      {notes.length > 0 && (
        <ul className="flex flex-col gap-y-1">
          {notes.map((n, i) => (
            <li key={i}>
              <Text size="xsmall" className="text-ui-fg-subtle">
                {shortDate(n.at, lang)} · {n.staff_name || n.staff_id || "—"}
              </Text>
              <Text size="small" className="whitespace-pre-wrap">
                {n.text}
              </Text>
            </li>
          ))}
        </ul>
      )}
      {canEdit && (
        <div className="flex flex-col gap-y-2">
          <Textarea
            aria-label={t({ en: "New internal note", bn: "নতুন অভ্যন্তরীণ নোট" })}
            rows={2}
            maxLength={STAFF_NOTE_MAX}
            placeholder={t({
              en: "Add a note (only staff see this)",
              bn: "নোট লিখুন (শুধু স্টাফরা দেখতে পাবেন)",
            })}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <div className="flex justify-end">
            <Button
              size="small"
              disabled={!text.trim()}
              isLoading={save.isPending}
              onClick={() => save.mutate()}
            >
              {t({ en: "Add note", bn: "নোট যোগ করুন" })}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function CourierForm({
  data,
  f,
  couriers,
  cash,
}: {
  data: Loaded;
  f: Fulfillment;
  couriers: Courier[];
  cash: ParcelCash | undefined;
}) {
  const { t } = useLang();
  const qc = useQueryClient();
  const [code, setCode] = useState<string>(defaultCourier(couriers));
  const [otherName, setOtherName] = useState("");
  const [tracking, setTracking] = useState("");
  const [url, setUrl] = useState("");
  const [carriedBy, setCarriedBy] = useState("");
  const own = code === OWN_DELIVERY;
  const [checked, setChecked] = useState(false);
  // Names to choose from; the field also takes any other name, so a failure here blocks nothing.
  const people = useQuery({
    queryKey: ["delivery-people"],
    queryFn: () => apiGet<{ names: string[] }>("/admin/delivery-people"),
    enabled: own,
    staleTime: 5 * 60_000,
  });
  const [place, setPlace] = useState<Record<string, string>>({});
  const courier = couriers.find((c) => c.code === code);
  const destination = bookingDestination(courier, place);
  const label = courier && courierLabel(courier);
  const cashText = parcelCashText(cash, f);
  // What a test booking would send: it counts the order's other test parcels.
  const testCash = courier?.sandbox ? parcelCashText(cash, f, true) : null;
  const cashLine = cashText && (
    <div>
      <Text size="small" weight="plus" data-parcel-cash>
        {t(cashText)}
      </Text>
      <Help
        en="This is saved when the parcel is shipped. If the order or its parcels changed after you printed the label, print it again."
        bn="পার্সেল পাঠানোর সময় এটি সেভ হয়। লেবেল প্রিন্টের পর অর্ডার বা পার্সেল বদলালে লেবেলটি আবার প্রিন্ট করুন।"
      />
    </div>
  );
  const name = courierToSave(courier, otherName);
  const urlError = trackingUrlError(url);
  const numberError = trackingNumberError(tracking);
  const pending = pendingBooking(f);
  const earlier = earlierParcel(data.order.fulfillments);
  const mustCheck = !!pending || earlier !== null;
  const portalWarning = pending ? (
    <Text size="small" className="text-ui-fg-error">
      {t({
        en: `An earlier booking got no clear answer. Look for reference ${pending.reference} on the courier portal first.`,
        bn: `আগের বুকিংয়ের কোনো স্পষ্ট উত্তর পাওয়া যায়নি। আগে কুরিয়ার পোর্টালে ${pending.reference} রেফারেন্সটি খুঁজুন।`,
      })}
      {/* Own delivery has no number field below. */}
      {!own &&
        ` ${t({
          en: "If the parcel is there, enter its tracking number below instead of booking again.",
          bn: "পার্সেলটি সেখানে থাকলে আবার বুক না করে নিচে তার ট্র্যাকিং নম্বর লিখুন।",
        })}`}
    </Text>
  ) : earlier !== null ? (
    <Text size="small" className="text-ui-fg-error">
      {t({
        en: `An earlier parcel of this order (${earlier}) was cancelled here but may still be at the courier. Look for it on the courier portal first, so the goods are not sent twice.`,
        bn: `এই অর্ডারের আগের একটি পার্সেল (${earlier}) এখানে বাতিল করা হয়েছে, কিন্তু কুরিয়ারের কাছে এখনো থাকতে পারে। পণ্য যেন দুবার না যায়, আগে কুরিয়ার পোর্টালে খুঁজে দেখুন।`,
      })}
    </Text>
  ) : null;
  const done = () => {
    toast.success(
      t(
        own
          ? { en: "Marked as sent", bn: "পাঠানো হয়েছে বলে মার্ক হয়েছে" }
          : { en: "Marked as shipped", bn: "কুরিয়ারে দেওয়া হয়েছে" },
      ),
    );
    qc.invalidateQueries({ queryKey: ["orders"] });
  };
  const ship = useMutation({
    // One core call (orders.fulfil): labels + the courier name for the fulfilment's metadata.
    mutationFn: () =>
      apiPost(
        `/admin/orders/${data.order.id}/fulfillments/${f.id}/shipments`,
        own
          ? ownDeliveryBody(f, carriedBy, mustCheck && checked)
          : shipmentBody(f, name, tracking, url),
      ),
    onSuccess: done,
    onError: (e) => {
      toast.error(t(errorText(e)));
      // The parcel may have changed since the page was opened: show what is asked for now.
      qc.invalidateQueries({ queryKey: orderCardKey(data.order.id, "helper") });
    },
  });
  // Courier API (#468, #471): the server books the parcel and fills in the tracking number.
  const book = useMutation({
    mutationFn: () =>
      apiPost(`/admin/orders/${data.order.id}/fulfillments/${f.id}/courier-booking`, {
        courier: code,
        ...(mustCheck && { checked: true }),
        ...(destination && { destination }),
        // What the button said: the server refuses when the mode was switched since.
        sandbox: !!courier?.sandbox,
      }),
    onSuccess: done,
    onError: (e) => {
      toast.error(t(errorText(e)));
      // A lost answer leaves a "check the portal first" marker on the parcel: show it.
      qc.invalidateQueries({ queryKey: orderCardKey(data.order.id, "helper") });
      qc.invalidateQueries({ queryKey: ["couriers"] });
    },
  });
  return (
    <div className="flex flex-col gap-y-2 rounded-md border p-3">
      {testCash ? (
        <Text size="small" weight="plus" data-test-cash>
          {t(testCash)}
        </Text>
      ) : (
        cashLine
      )}
      {courier?.api && label && (
        <div className="flex flex-col gap-y-1">
          {courier.destination?.map((k) => (
            <div key={k} className="flex flex-col gap-y-1">
              <Label htmlFor={`dest-${k}-${f.id}`}>
                {DESTINATION_LABELS[k] ? t(DESTINATION_LABELS[k]) : k}
              </Label>
              <Input
                id={`dest-${k}-${f.id}`}
                maxLength={40}
                value={place[k] ?? ""}
                onChange={(e) => setPlace({ ...place, [k]: e.target.value })}
              />
            </div>
          ))}
          {!!courier.destination?.length && (
            <Help
              en={`${courier.name} needs these in its own spelling, as its panel lists them.`}
              bn={`${courier.name}-এর প্যানেলে যেভাবে লেখা আছে, ঠিক সেই বানানে লিখুন।`}
            />
          )}
          <Button
            size="small"
            className="self-start"
            data-courier-ship
            isLoading={book.isPending}
            disabled={ship.isPending || destination === null}
            onClick={() => book.mutate()}
          >
            {mustCheck
              ? t({
                  en: `I checked the courier portal: book with ${label.en} again`,
                  bn: `কুরিয়ার পোর্টালে দেখেছি, ${label.bn}-এ আবার বুক করুন`,
                })
              : t({ en: `Book with ${label.en}`, bn: `${label.bn}-এ বুক করুন` })}
          </Button>
          {portalWarning}
          {courier.sandbox && (
            <Help
              en="Test mode: no real parcel is booked, and the customer gets no email or tracking number."
              bn="টেস্ট মোড: আসল কোনো পার্সেল বুক হবে না, গ্রাহক কোনো ইমেইল বা ট্র্যাকিং নম্বর পাবেন না।"
            />
          )}
          <Help
            en="Books the parcel with the courier and fills in the tracking number. If it fails, book on the courier's website and enter the tracking number below."
            bn="কুরিয়ারে পার্সেল বুক হবে এবং ট্র্যাকিং নম্বর নিজে থেকেই বসবে। বুকিং না হলে কুরিয়ারের ওয়েবসাইটে বুক করে নিচে ট্র্যাকিং নম্বর লিখুন।"
          />
        </div>
      )}
      <div className="flex flex-col gap-y-1">
        <Label>{t({ en: "Courier", bn: "কুরিয়ার" })}</Label>
        <Select value={code} onValueChange={setCode}>
          <Select.Trigger aria-label={t({ en: "Courier", bn: "কুরিয়ার" })}>
            <Select.Value />
          </Select.Trigger>
          <Select.Content>
            {couriers.map((c) => (
              <Select.Item key={c.code} value={c.code}>
                {c.code === OTHER_COURIER
                  ? t({ en: "Other", bn: "অন্যান্য" })
                  : c.code === OWN_DELIVERY
                    ? t(OWN_DELIVERY_NAME)
                    : c.name}
              </Select.Item>
            ))}
          </Select.Content>
        </Select>
        {code === OTHER_COURIER && (
          <Input
            aria-label={t({ en: "Courier name", bn: "কুরিয়ারের নাম" })}
            placeholder={t({ en: "Courier name", bn: "কুরিয়ারের নাম" })}
            value={otherName}
            onChange={(e) => setOtherName(e.target.value)}
          />
        )}
      </div>
      {own && mustCheck && (
        <div className="flex flex-col gap-y-1">
          {portalWarning}
          <div className="flex items-center gap-x-2">
            <Checkbox
              id={`checked-${f.id}`}
              checked={checked}
              onCheckedChange={(v) => setChecked(v === true)}
            />
            <Label htmlFor={`checked-${f.id}`}>
              {t({
                en: "I checked the courier portal: there is no active booking for this parcel.",
                bn: "কুরিয়ার পোর্টালে দেখেছি: এই পার্সেলের কোনো চালু বুকিং নেই।",
              })}
            </Label>
          </div>
        </div>
      )}
      {own ? (
        <div className="flex flex-col gap-y-1">
          <Label htmlFor={`carrier-${f.id}`}>
            {t({ en: "Who brings it (optional)", bn: "কে নিয়ে যাচ্ছেন (ঐচ্ছিক)" })}
          </Label>
          <Input
            id={`carrier-${f.id}`}
            list={`carriers-${f.id}`}
            maxLength={60}
            value={carriedBy}
            onChange={(e) => setCarriedBy(e.target.value)}
          />
          <datalist id={`carriers-${f.id}`}>
            {people.data?.names.map((n) => (
              <option key={n} value={n} />
            ))}
          </datalist>
          <Help
            en="Only staff see this name. The customer reads that your own team brings the parcel; there is no tracking number."
            bn="এই নাম শুধু স্টাফ দেখতে পান। গ্রাহক জানবেন যে আপনাদের নিজস্ব টিম পার্সেলটি পৌঁছে দেবে; কোনো ট্র্যাকিং নম্বর থাকবে না।"
          />
        </div>
      ) : (
        <>
          <div className="flex flex-col gap-y-1">
            <Label htmlFor={`trk-${f.id}`}>
              {t({ en: "Tracking number", bn: "ট্র্যাকিং নম্বর" })}
            </Label>
            <Input
              id={`trk-${f.id}`}
              value={tracking}
              onChange={(e) => setTracking(e.target.value)}
            />
            {numberError && (
              <Text size="xsmall" className="text-ui-fg-error">
                {t(numberError)}
              </Text>
            )}
          </div>
          <div className="flex flex-col gap-y-1">
            <Label htmlFor={`url-${f.id}`}>
              {t({ en: "Tracking link (optional)", bn: "ট্র্যাকিং লিংক (ঐচ্ছিক)" })}
            </Label>
            <Input
              id={`url-${f.id}`}
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
            />
            {courier?.tracking_url_template && !url ? (
              <Help
                en="Leave empty: the customer gets this courier's tracking link automatically."
                bn="ফাঁকা রাখুন: গ্রাহক এই কুরিয়ারের ট্র্যাকিং লিংক নিজে থেকেই পাবেন।"
              />
            ) : (
              <Help
                en="Only a link that starts with https://, to the website of a courier whose link is saved under Settings → Business & legal → Couriers. If you have none, leave this empty: the customer still gets the courier and the tracking number."
                bn="শুধু https:// দিয়ে শুরু হওয়া লিংক দিন, আর তা এমন কুরিয়ারের ওয়েবসাইটের হতে হবে, যার লিংক Settings → Business & legal → কুরিয়ার ট্যাবে সেভ করা আছে। লিংক না থাকলে ঘরটি ফাঁকা রাখুন: গ্রাহক তবু কুরিয়ারের নাম ও ট্র্যাকিং নম্বর পাবেন।"
              />
            )}
            {urlError && (
              <Text size="xsmall" className="text-ui-fg-error">
                {t(urlError)}
              </Text>
            )}
          </div>
        </>
      )}
      {testCash && cashLine}
      <div className="flex justify-end">
        <Button
          size="small"
          data-courier-ship
          disabled={
            book.isPending ||
            (own && mustCheck && !checked) ||
            (!own && (!name || !tracking.trim() || !!numberError || !!urlError))
          }
          isLoading={ship.isPending}
          onClick={() => ship.mutate()}
        >
          {own
            ? t({ en: "Mark as sent", bn: "পাঠানো হয়েছে বলে মার্ক করুন" })
            : t({ en: "Mark as shipped", bn: "কুরিয়ারে দেওয়া হয়েছে বলে মার্ক করুন" })}
        </Button>
      </div>
    </div>
  );
}

function CourierSection({ data, canFulfil }: { data: Loaded; canFulfil: boolean }) {
  const { lang, t } = useLang();
  const waiting = waitingForCourier(data.order.fulfillments);
  const shipped = (data.order.fulfillments ?? []).filter((f) => f.shipped_at && !f.canceled_at);
  // Came back or lost (issue 1965): kept here, so staff see what happened before.
  const closed = (data.order.fulfillments ?? []).flatMap((f) => {
    const mark = notArrivedOf(f);
    return mark ? [{ f, mark }] : [];
  });
  /** The number staff know the parcel by, or who brings it. */
  const nameOf = (f: Fulfillment) =>
    f.labels?.[0]?.tracking_number ??
    sandboxNumber(f) ??
    (ownCarrier(f) === null ? courierName(f) : ownCarrier(f) || t(OWN_DELIVERY_NAME));
  // The courier list comes from the server (#702); if it fails, staff see why (no silent list).
  const couriersQ = useQuery({
    queryKey: ["couriers"],
    queryFn: () => apiGet<{ couriers: Courier[] }>("/admin/couriers"),
    enabled: canFulfil && (waiting.length > 0 || shipped.some((f) => courierStatus(f))),
    staleTime: 5 * 60_000,
  });
  // Cancelling with the courier, for a parcel booked by API with a courier whose API can.
  const prompt = usePrompt();
  const qc = useQueryClient();
  const cancel = useMutation({
    mutationFn: (f: Fulfillment) =>
      apiPost(`/admin/orders/${data.order.id}/fulfillments/${f.id}/courier-booking/cancel`, {
        reason: "Cancelled by the shop",
      }),
    onSuccess: () => {
      toast.success(t({ en: "Cancelled with the courier", bn: "কুরিয়ারে বাতিল করা হয়েছে" }));
      qc.invalidateQueries({ queryKey: orderCardKey(data.order.id, "helper") });
    },
    onError: (e) => toast.error(t(errorText(e))),
    // Also after an unclear answer: which parcel collects the cash may no longer be certain.
    onSettled: () => qc.invalidateQueries({ queryKey: ["orders", "detail", data.order.id] }),
  });
  async function confirmCancel(f: Fulfillment, name: Pair) {
    const ok = await prompt({
      variant: "confirmation",
      title: t({
        en: `Cancel this parcel with ${name.en}?`,
        bn: `${name.bn}-এ এই পার্সেল বাতিল করবেন?`,
      }),
      description: t({
        en: "The courier is told not to deliver it. The order itself is not changed.",
        bn: "কুরিয়ারকে ডেলিভারি না করতে বলা হবে। অর্ডারে কোনো পরিবর্তন হবে না।",
      }),
      confirmText: t({ en: "Cancel the parcel", bn: "পার্সেল বাতিল করুন" }),
      cancelText: t({ en: "Keep it", bn: "রেখে দিন" }),
    });
    if (ok) cancel.mutate(f);
  }
  // Under Medusa's own order key, so cancelling a parcel in its screen refreshes this too.
  const cash = useQuery({
    queryKey: ["orders", "detail", data.order.id, "parcel-cash"],
    queryFn: () => apiGet<ParcelCash>(`/admin/orders/${data.order.id}/parcel-cash`),
    enabled: data.cod,
  }).data;
  const uncollected = uncollectedText(cash);
  const cashText = (f: Fulfillment) => {
    const text = parcelCashText(cash, f);
    return text ? ` · ${t(text)}` : "";
  };
  // The courier's own status of a parcel booked by API, e.g. " · In transit (In_Transit)".
  const statusText = (f: Fulfillment) => {
    const s = courierStatus(f);
    return s ? ` · ${t(s.label)}${s.raw ? ` (${s.raw})` : ""}` : "";
  };
  return (
    <div lang={lang} className="flex flex-col gap-y-3 px-6 py-4">
      <Text weight="plus">{t({ en: "Courier booking (manual)", bn: "কুরিয়ার বুকিং (হাতে)" })}</Text>
      <Help
        en='Book on the courier&apos;s website, then enter the tracking number here. If your own people bring the parcel, choose "Own delivery". The customer gets the shipped email.'
        bn='কুরিয়ারের ওয়েবসাইটে বুকিং দিন, তারপর এখানে ট্র্যাকিং নম্বর লিখুন। নিজেদের লোক পার্সেল নিয়ে গেলে "নিজস্ব ডেলিভারি" বেছে নিন। গ্রাহক ইমেইলে জানতে পারবেন।'
      />
      {uncollected && (
        <Text size="small" className="text-ui-fg-error" data-uncollected-cash>
          {t(uncollected)}
        </Text>
      )}
      {shipped.flatMap((f) =>
        (f.labels ?? []).map((l) => (
          <Text key={`${f.id}-${l.tracking_number}`} size="small">
            {t({ en: "Shipped", bn: "কুরিয়ারে দেওয়া হয়েছে" })} ·{" "}
            {courierName(f) ?? t({ en: "Courier", bn: "কুরিয়ার" })} · {l.tracking_number}
            {statusText(f)}
            {cashText(f)}
            {safeTrackingHref(l.tracking_url) && (
              <>
                {" · "}
                <a
                  href={safeTrackingHref(l.tracking_url)!}
                  target="_blank"
                  rel="noreferrer"
                  className="text-ui-fg-interactive-hover hover:underline"
                >
                  {t({ en: "Track", bn: "ট্র্যাক করুন" })}
                </a>
              </>
            )}
          </Text>
        )),
      )}
      {shipped
        .filter((f) => ownCarrier(f) !== null)
        .map((f) => (
          <Text key={`own-${f.id}`} size="small" data-own-delivery>
            {t({ en: "Sent", bn: "পাঠানো হয়েছে" })} · {t(OWN_DELIVERY_NAME)}
            {ownCarrier(f) && ` · ${ownCarrier(f)}`}
            {cashText(f)}
          </Text>
        ))}
      {shipped
        .filter((f) => sandboxNumber(f) !== null)
        .map((f) => (
          <Text key={`test-${f.id}`} size="small">
            {t({ en: "Test booking, no real parcel", bn: "টেস্ট বুকিং, আসল পার্সেল নেই" })} ·{" "}
            {courierName(f) ?? t({ en: "Courier", bn: "কুরিয়ার" })} · {sandboxNumber(f)}
            {statusText(f)}
          </Text>
        ))}
      {canFulfil &&
        shipped.map((f) => {
          const courier = cancellableWith(f, couriersQ.data?.couriers ?? []);
          return (
            courier && (
              <div key={`cancel-${f.id}`}>
                <Button
                  size="small"
                  variant="secondary"
                  isLoading={cancel.isPending}
                  onClick={() => confirmCancel(f, courierLabel(courier))}
                >
                  {t({
                    en: `Cancel with ${courierLabel(courier).en}`,
                    bn: `${courierLabel(courier).bn}-এ বাতিল করুন`,
                  })}
                </Button>
              </div>
            )
          );
        })}
      {canFulfil &&
        shipped
          .filter((f) => !f.delivered_at)
          .map((f) => (
            <ParcelNotArrived
              key={`back-${f.id}`}
              orderId={data.order.id}
              parcelId={f.id}
              name={shipped.length > 1 ? nameOf(f) : null}
            />
          ))}
      {closed.map(({ f, mark }) => (
        <Text key={`closed-${f.id}`} size="small" data-testid="parcel-closed">
          {[t(NOT_ARRIVED[mark.result]), nameOf(f), shortDate(mark.at, lang)]
            .filter(Boolean)
            .join(" · ")}
        </Text>
      ))}
      {canFulfil && waiting.length > 0 && couriersQ.isError && (
        <Text size="small" className="text-ui-fg-error">
          {t({ en: "Could not load the courier list:", bn: "কুরিয়ারের তালিকা আনা যায়নি:" })}{" "}
          {t(errorText(couriersQ.error))}
        </Text>
      )}
      {canFulfil &&
        couriersQ.data &&
        waiting.map((f) => (
          <CourierForm
            key={f.id}
            data={data}
            f={f}
            couriers={couriersQ.data.couriers}
            cash={cash}
          />
        ))}
      {canFulfil && waiting.length === 0 && shipped.length === 0 && (
        <Help
          en="First create the fulfilment (Fulfill items) above, then book the courier."
          bn='আগে ওপরে "Fulfill items" দিয়ে পণ্য প্যাক করুন, তারপর কুরিয়ার বুক করুন।'
        />
      )}
    </div>
  );
}

/** Wording of the money reminder: Cash on Delivery, or paid at the showroom counter (#823). */
const CASH_TEXT = {
  cod: {
    title: { en: "Cash on Delivery money", bn: "ক্যাশ অন ডেলিভারির টাকা" },
    help: {
      en: "The order is delivered. Record the cash once the courier or the customer has paid the shop.",
      bn: "অর্ডার ডেলিভারি হয়েছে। কুরিয়ার বা গ্রাহক দোকানে টাকা দিলে ক্যাশ রেকর্ড করুন।",
    },
    saved: { en: "Cash recorded", bn: "ক্যাশ পাওয়ার তথ্য সেভ হয়েছে" },
    ask: (amount: string) => ({ en: `Cash received: ${amount}?`, bn: `${amount} ক্যাশ পেয়েছেন?` }),
    askHelp: {
      en: "Confirm only when the shop has the money. This marks the order as paid and cannot be undone here.",
      bn: "টাকা দোকানে পৌঁছালে তবেই কনফার্ম করুন। অর্ডারটি পেইড বলে মার্ক হবে, এখান থেকে আর বদলানো যাবে না।",
    },
    confirm: { en: "Cash received", bn: "ক্যাশ পেয়েছি" },
  },
  showroom: {
    title: { en: "Showroom payment", bn: "শোরুমে পেমেন্ট" },
    help: {
      en: "The customer has collected the order. Record the payment once they have paid at the counter.",
      bn: "গ্রাহক অর্ডার নিয়ে গেছেন। কাউন্টারে টাকা দিলে পেমেন্ট রেকর্ড করুন।",
    },
    saved: { en: "Payment recorded", bn: "পেমেন্ট পাওয়ার তথ্য সেভ হয়েছে" },
    ask: (amount: string) => ({
      en: `Payment received: ${amount}?`,
      bn: `${amount} পেমেন্ট পেয়েছেন?`,
    }),
    askHelp: {
      en: "Confirm only when the customer has paid at the showroom. This marks the order as paid and cannot be undone here.",
      bn: "গ্রাহক শোরুমে টাকা দিলে তবেই কনফার্ম করুন। অর্ডারটি পেইড বলে মার্ক হবে, এখান থেকে আর বদলানো যাবে না।",
    },
    confirm: { en: "Payment received", bn: "পেমেন্ট পেয়েছি" },
  },
} as const;

type CashDue = ReturnType<typeof cashToRecord>[number];

// The two amounts to choose from are long texts: they wrap on a phone.
const CASH_BUTTON = "h-auto max-w-full self-start whitespace-normal break-words text-left";

/** The order's total changed after it left the shop (issue 1845): instead of `help` and `askHelp`. */
type ChangeText = {
  help: Pair;
  askHelp?: Pair;
  /** The total went down: staff choose between two amounts. */
  choice?: { full: Pair; lower: Pair; ask: Pair; askHelp: Pair };
};
const changeText = (c: CashChange): ChangeText => {
  const [a, b] = [formatTaka(c.amount), formatTaka(c.other)];
  if (c.kind === "up") {
    return {
      help: {
        en: `Record ${a} once the shop has it: that was the amount to collect when the order left the shop. The total went up later. After you record it, a button for the other ${b} appears.`,
        bn: `দোকান টাকা পেলে ${a} রেকর্ড করুন: অর্ডার দোকান থেকে যাওয়ার সময় এই টাকাই নেওয়ার কথা ছিল। মোট টাকা পরে বেড়েছে। এটি রেকর্ড করলে বাকি ${b} রেকর্ড করার বাটন আসবে।`,
      },
      askHelp: {
        en: `Confirm only when the shop has ${a}. The other ${b} is recorded separately. This cannot be undone here.`,
        bn: `দোকান ${a} পেলে তবেই কনফার্ম করুন। বাকি ${b} আলাদা করে রেকর্ড করতে হবে। এখান থেকে আর বদলানো যাবে না।`,
      },
    };
  }
  if (c.kind === "rest") {
    return {
      help: {
        en: `Collect the other ${a} from the customer, then record it here. It was added after the order left the shop. ${b} is already recorded.`,
        bn: `গ্রাহকের কাছ থেকে বাকি ${a} নিন, তারপর এখানে রেকর্ড করুন। অর্ডার দোকান থেকে যাওয়ার পর এই টাকা যোগ হয়েছে। ${b} আগেই রেকর্ড হয়েছে।`,
      },
    };
  }
  const low = formatTaka(c.lower);
  const none = c.lower === 0;
  return {
    help: none
      ? {
          en: `Did the customer pay anything? When the order left the shop, ${a} was to be collected. Now nothing is to be paid. Ask the courier or the person who delivered it, then choose.`,
          bn: `গ্রাহক কি কোনো টাকা দিয়েছেন? অর্ডার দোকান থেকে যাওয়ার সময় ${a} নেওয়ার কথা ছিল, এখন কিছুই দেওয়ার কথা নয়। কুরিয়ার বা যিনি ডেলিভারি দিয়েছেন তাঁর কাছ থেকে জেনে নিন, তারপর বেছে নিন।`,
        }
      : {
          en: `What did the customer pay? When the order left the shop, ${a} was to be collected. Now only ${low} is to be paid. Wait until the shop has the money, then choose.`,
          bn: `গ্রাহক কত টাকা দিয়েছেন? অর্ডার দোকান থেকে যাওয়ার সময় ${a} নেওয়ার কথা ছিল, এখন দেওয়ার কথা শুধু ${low}। দোকান টাকা পাওয়া পর্যন্ত অপেক্ষা করুন, তারপর বেছে নিন।`,
        },
    askHelp: {
      en: `Confirm only when the shop has ${a}. The Owner must then refund ${b} to the customer: this does not happen by itself. This cannot be undone here.`,
      bn: `দোকান ${a} পেলে তবেই কনফার্ম করুন। এরপর মালিক গ্রাহককে ${b} রিফান্ড করবেন, এটি নিজে থেকে হয় না। এখান থেকে আর বদলানো যাবে না।`,
    },
    choice: {
      full: {
        en: `Paid ${a}: the Owner refunds ${b}`,
        bn: `${a} দিয়েছেন: মালিক ${b} রিফান্ড করবেন`,
      },
      lower: none
        ? { en: "Paid nothing: no refund", bn: "কোনো টাকা দেননি: রিফান্ড নেই" }
        : { en: `Paid only ${low}: no refund`, bn: `শুধু ${low} দিয়েছেন: রিফান্ড নেই` },
      ask: none
        ? { en: "Paid nothing?", bn: "কোনো টাকা দেননি?" }
        : { en: `Paid only ${low}?`, bn: `শুধু ${low} দিয়েছেন?` },
      askHelp: none
        ? {
            en: "Confirm only when you are sure that the customer paid nothing, not even to the courier. If money may still come, go back. This cannot be undone here.",
            bn: "গ্রাহক কুরিয়ারকেও কোনো টাকা দেননি, এটা নিশ্চিত হলে তবেই কনফার্ম করুন। টাকা এখনো আসার কথা থাকলে ফিরে যান। এখান থেকে আর বদলানো যাবে না।",
          }
        : {
            en: `Confirm only when the customer paid exactly ${low} and the shop has it. If the customer paid ${a}, go back: otherwise nobody refunds the ${b}. This cannot be undone here.`,
            bn: `গ্রাহক ঠিক ${low} দিয়ে থাকলে এবং দোকান তা পেলে তবেই কনফার্ম করুন। গ্রাহক ${a} দিয়ে থাকলে ফিরে যান, নইলে ${b} রিফান্ড হবে না। এখান থেকে আর বদলানো যাবে না।`,
          },
    },
  };
};
/** All that the delivered parcels brought is recorded; the rest is for one still to come (issue 2100). */
const comesLater = (amount: string, onItsWay: boolean): Pair =>
  onItsWay
    ? {
        en: `${amount} is to be collected with a parcel that is booked or on its way. Record it here after that delivery. Did the customer pay it already? Then call the courier or the person who delivers it, so that it is not collected again. Record it here after the delivery all the same.`,
        bn: `${amount} নেওয়ার কথা এমন একটি পার্সেলের সাথে, যেটি বুক করা হয়েছে বা পথে আছে। ওই ডেলিভারির পরে টাকাটি এখানে রেকর্ড করুন। গ্রাহক টাকাটি আগেই দিয়ে দিয়েছেন? তাহলে কুরিয়ারকে বা যিনি ডেলিভারি দিচ্ছেন তাঁকে কল করুন, যাতে টাকাটি আবার না নেওয়া হয়। এ ক্ষেত্রেও ডেলিভারির পরেই এখানে রেকর্ড করুন।`,
      }
    : {
        en: `${amount} is to be collected with a parcel that has not been sent yet. Record it here after that delivery. Did the customer pay it already? Then record it above with “Record an advance” before the parcel is booked from our admin or sent.`,
        bn: `${amount} নেওয়ার কথা এমন একটি পার্সেলের সাথে, যেটি এখনো পাঠানো হয়নি। ওই ডেলিভারির পরে টাকাটি এখানে রেকর্ড করুন। গ্রাহক টাকাটি আগেই দিয়ে দিয়েছেন? তাহলে পার্সেলটি আমাদের অ্যাডমিন থেকে বুক করার বা পাঠানোর আগে ওপরে “অগ্রিম রেকর্ড করুন” দিয়ে টাকাটি রেকর্ড করুন।`,
      };
/** The total went down and another parcel with cash is on its way: nobody can say yet what was paid. */
const STILL_ON_ITS_WAY: Pair = {
  en: "Another parcel of this order is still on its way with cash to collect. Record the money after that parcel is delivered too.",
  bn: "এই অর্ডারের আরেকটি পার্সেল এখনো পথে আছে, সেটিতেও ক্যাশ নেওয়ার কথা। ওই পার্সেলটিও ডেলিভারি হওয়ার পরে টাকা রেকর্ড করুন।",
};
const CLOSE_IT_FIRST: Pair = {
  en: 'If that parcel came back or is lost, first press "The parcel came back or is lost" above, under "Courier booking (manual)", and save what happened. After that you can record the money here.',
  bn: 'ওই পার্সেলটি ফেরত এলে বা হারিয়ে গেলে আগে ওপরে "কুরিয়ার বুকিং (হাতে)" অংশে "পার্সেল ফেরত এসেছে বা হারিয়ে গেছে" চাপুন এবং কী হয়েছে তা সেভ করুন। এরপর এখানে টাকা রেকর্ড করতে পারবেন।',
};
/** The same when the delivered parcels' cash is recorded already (`ahead`): nothing is left to record then. */
const CLOSE_IT_ONLY: Pair = {
  en: 'If that parcel came back or is lost, press "The parcel came back or is lost" above, under "Courier booking (manual)", and save what happened. Then there is nothing to record here any more. If the customer still has to pay something, it is collected with the next parcel.',
  bn: 'ওই পার্সেলটি ফেরত এলে বা হারিয়ে গেলে ওপরে "কুরিয়ার বুকিং (হাতে)" অংশে "পার্সেল ফেরত এসেছে বা হারিয়ে গেছে" চাপুন এবং কী হয়েছে তা সেভ করুন। তখন এখানে আর কিছু রেকর্ড করতে হবে না। গ্রাহকের আরও টাকা দেওয়ার কথা থাকলে তা পরের পার্সেলের সাথে নেওয়া হবে।',
};
/** A parcel is coming back and nothing is owed: closing the parcel also closes the open payment. */
const NOTHING_TO_COLLECT: Pair = {
  en: "Nothing is to be collected. When the parcel that is coming back is in the shop, press “The parcel came back or is lost” above, under “Courier booking (manual)”.",
  bn: "কোনো টাকা নিতে হবে না। যে পার্সেলটি ফেরত আসছে, সেটি দোকানে পৌঁছালে ওপরে “কুরিয়ার বুকিং (হাতে)” অংশে “পার্সেল ফেরত এসেছে বা হারিয়ে গেছে” চাপুন।",
};
const NO_BUTTON: Pair = {
  en: "Don't have the button? Ask the Manager.",
  bn: "বাটনটি নেই? ম্যানেজারকে বলুন।",
};
const LOST_ASK: Pair = {
  en: "Another parcel of this order is still marked as on its way. First make sure that it brings no more cash. If money still comes later, record it under Orders → Cash on delivery.",
  bn: "এই অর্ডারের আরেকটি পার্সেল এখনো পথে আছে বলে দেখাচ্ছে। আগে নিশ্চিত হয়ে নিন যে সেটি থেকে আর কোনো ক্যাশ আসবে না। তবুও পরে টাকা এলে তা Orders → Cash on delivery পেজে রেকর্ড করুন।",
};
const SAVED_NOTHING: Pair = {
  en: "Saved: the customer paid nothing",
  bn: "সেভ হয়েছে: গ্রাহক কোনো টাকা দেননি",
};

/**
 * The goods came back, the customer paid nothing and only the delivery charge is still owed (issue
 * 1942): the Owner may give it up, with a note. The server checks both again.
 */
function GiveUpDelivery({ orderId, amount }: { orderId: string; amount: number }) {
  const { t } = useLang();
  const prompt = usePrompt();
  const qc = useQueryClient();
  const { me } = usePermissions();
  const [note, setNote] = useState("");
  const a = formatTaka(amount);
  const save = useMutation({
    mutationFn: () =>
      apiPost(`/admin/orders/${orderId}/give-up-delivery`, { amount, note: note.trim() }),
    onSuccess: () =>
      toast.success(
        t({
          en: `Saved: the customer paid nothing. The ${a} is given up.`,
          bn: `সেভ হয়েছে: গ্রাহক কোনো টাকা দেননি। ${a} ছেড়ে দেওয়া হয়েছে।`,
        }),
      ),
    onError: (e) => toast.error(t(errorText(e))),
    // Also after an error: the amounts may be others now.
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["orders"] });
    },
  });
  if (me?.role !== "owner") {
    return (
      <Help
        en="If the customer paid nothing at all, record nothing and tell the Owner. Only the Owner can give up the delivery charge."
        bn="গ্রাহক কোনো টাকাই না দিয়ে থাকলে কিছু রেকর্ড করবেন না, মালিককে বলুন। ডেলিভারি চার্জ শুধু মালিক ছেড়ে দিতে পারেন।"
      />
    );
  }
  async function confirm() {
    const ok = await prompt({
      variant: "confirmation",
      title: t({ en: `Give up ${a}?`, bn: `${a} ছেড়ে দেবেন?` }),
      description: t({
        en: `Confirm only when you are sure that the customer paid nothing, not even to the courier. The order's total goes down by ${a}, and nobody asks the customer for it any more. This cannot be undone here.`,
        bn: `গ্রাহক কুরিয়ারকেও কোনো টাকা দেননি, এটা নিশ্চিত হলে তবেই কনফার্ম করুন। অর্ডারের মোট টাকা ${a} কমে যাবে, গ্রাহকের কাছে এই টাকা আর চাওয়া হবে না। এখান থেকে আর বদলানো যাবে না।`,
      }),
      confirmText: t({ en: `Give up ${a}`, bn: `${a} ছেড়ে দিন` }),
      cancelText: t({ en: "Cancel", bn: "বাতিল" }),
    });
    if (ok) save.mutate();
  }
  return (
    <div className="flex flex-col gap-y-2">
      <Help
        en={`Did the customer pay nothing at all? Then you, the Owner, can give up the delivery charge of ${a}. Write down why.`}
        bn={`গ্রাহক কি কোনো টাকাই দেননি? তাহলে মালিক হিসেবে আপনি ডেলিভারি চার্জের ${a} ছেড়ে দিতে পারেন। কেন ছাড়ছেন, তা লিখুন।`}
      />
      <Label size="xsmall" htmlFor="give-up-note">
        {t({ en: "Note (only staff see this)", bn: "নোট (শুধু স্টাফরা দেখতে পাবেন)" })}
      </Label>
      <Textarea
        id="give-up-note"
        rows={2}
        maxLength={500}
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />
      <Help {...NO_CUSTOMER_DETAILS} />
      <Button
        size="small"
        variant="secondary"
        className={CASH_BUTTON}
        disabled={!note.trim() || save.isPending}
        onClick={confirm}
      >
        {t({ en: `Paid nothing, give up ${a}`, bn: `কোনো টাকা দেননি, ${a} ছেড়ে দিন` })}
      </Button>
    </div>
  );
}

/** `button` is the button's own Bangla text: Cash on Delivery and showroom have different ones. */
const cashUnsure = (button: string) => ({
  en: "It is not certain that the cash is recorded. Load this page again. If the button is still here, try again. If the button is gone and the order still shows money to pay, tell the developer.",
  bn: `ক্যাশ রেকর্ড হয়েছে কি না নিশ্চিত নয়। পেজটি আবার লোড করুন। "${button}" বাটনটি এখনো থাকলে আবার চেষ্টা করুন। বাটনটি আর নেই, কিন্তু অর্ডারে এখনো টাকা বাকি দেখালে ডেভেলপারকে জানান।`,
});

/**
 * Cash on Delivery money (#801) and pay-at-showroom money (#823): after delivery or pickup the
 * payment is still only authorised, and nothing on Medusa's page asks for it. This records the
 * money, together with the open amount this page shows, so that it is recorded once.
 */
function CashSection({
  data,
  canEdit,
  kind,
}: {
  data: Loaded;
  canEdit: boolean;
  kind: keyof typeof CASH_TEXT;
}) {
  const text = CASH_TEXT[kind];
  const { lang, t } = useLang();
  const prompt = usePrompt();
  const qc = useQueryClient();
  const { can } = usePermissions();
  const { order } = data;
  const payments = (order.payment_collections ?? []).flatMap((c) => c.payments ?? []);
  const open = cashToRecord(order.fulfillments, payments);
  // Only the server knows what the order owes. Under Medusa's own order key, as the parcels' cash.
  const state = useQuery({
    queryKey: ["orders", "detail", order.id, "cash-collected"],
    queryFn: () => apiGet<{ cash: OpenCash | null }>(`/admin/orders/${order.id}/cash-collected`),
    enabled: open.length === 1,
  });
  const paying = open.length === 1 ? payments.find((p) => p.id === open[0]!.id) : undefined;
  const cash = state.data?.cash;
  // Only the Owner says that a parcel on its way brings no more cash; the server checks it too.
  const canChoose = canEdit && (!cash?.waiting || can("refunds.create"));
  const change = paying && cash ? cashChange(paying, cash) : null;
  // One payment: how much of it to record, the server knows.
  const due = change ? [{ id: open[0]!.id, amount: change.amount }] : open;
  const changed = change && changeText(change);
  const capture = useMutation({
    mutationFn: ({ id, amount }: CashDue) =>
      cash
        ? apiPost(`/admin/orders/${order.id}/cash-collected`, {
            amount,
            open: cash.open,
            ...(cash.waiting && { parcel_lost: true }),
          })
        : apiPost(`/admin/payments/${id}/capture`, { amount }),
    onSuccess: (_answer, { amount }) => {
      toast.success(t(amount === 0 ? SAVED_NOTHING : text.saved));
    },
    // No clear answer: the payment may be saved without the order's balance (Medusa's own gap).
    onError: (e) => toast.error(t(isRefusal(e) ? errorText(e) : cashUnsure(text.confirm.bn))),
    // Also after an error: the amounts may be others now.
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["orders"] });
    },
  });
  if (!due.length) return null;
  if (cash?.record.kind === "ahead" && !cash.waiting) {
    // Nothing is owed any more, but the payment stays open until staff close the parcel.
    const nothing = !cash.record.amount;
    const out = (order.fulfillments ?? []).some(
      (f) => f.shipped_at && !f.delivered_at && !f.canceled_at,
    );
    if (nothing && !out) return null;
    return (
      <div lang={lang} className="flex flex-col gap-y-2 px-6 py-4" data-testid="cash-ahead">
        <Text weight="plus">{t(text.title)}</Text>
        <Help
          {...(nothing
            ? NOTHING_TO_COLLECT
            : comesLater(formatTaka(cash.record.amount), cash.on_its_way))}
        />
        {nothing && !can("orders.fulfil") && <Help {...NO_BUTTON} />}
      </div>
    );
  }
  async function confirm(p: CashDue, only?: { title: Pair; help: Pair }) {
    const amount = formatTaka(p.amount);
    const help = t(only?.help ?? changed?.askHelp ?? text.askHelp);
    const ok = await prompt({
      variant: "confirmation",
      title: t(only?.title ?? text.ask(amount)),
      description: cash?.waiting ? `${t(LOST_ASK)} ${help}` : help,
      // Nothing was received, so "Cash received" would say the opposite.
      confirmText: t(p.amount === 0 ? { en: "Confirm", bn: "কনফার্ম করুন" } : text.confirm),
      cancelText: t({ en: "Cancel", bn: "বাতিল" }),
    });
    if (ok) capture.mutate(p);
  }
  return (
    <div lang={lang} className="flex flex-col gap-y-2 px-6 py-4">
      <div className="flex items-center justify-between">
        <Text weight="plus">{t(text.title)}</Text>
        <Badge size="2xsmall" color="orange">
          {t({ en: "Not recorded yet", bn: "এখনো রেকর্ড হয়নি" })}
        </Badge>
      </div>
      <Help {...(cash?.waiting ? STILL_ON_ITS_WAY : (changed?.help ?? text.help))} />
      {canEdit && cash?.waiting && (
        <Help {...(cash.record.kind === "ahead" ? CLOSE_IT_ONLY : CLOSE_IT_FIRST)} />
      )}
      {canEdit && cash?.waiting && !can("orders.fulfil") && <Help {...NO_BUTTON} />}
      {changed?.choice && canChoose && (
        <Help
          en="If it was another amount, record nothing and tell the Owner."
          bn="টাকার অঙ্ক অন্য হলে কিছু রেকর্ড করবেন না, মালিককে বলুন।"
        />
      )}
      {state.isError && <Help {...errorText(state.error)} />}
      {!canEdit && (
        <Help
          en="Your role cannot record payments. Tell the manager or accounts."
          bn="আপনার রোল থেকে পেমেন্ট রেকর্ড করা যায় না। ম্যানেজার বা অ্যাকাউন্টসকে জানান।"
        />
      )}
      {canChoose &&
        due.map((p) => (
          <Button
            key={p.id}
            size="small"
            className={CASH_BUTTON}
            // Which case it is must be known first: a wrong amount cannot be undone.
            disabled={capture.isPending || (due.length === 1 && !state.isSuccess)}
            onClick={() => confirm(p)}
          >
            {changed?.choice
              ? t(changed.choice.full)
              : due.length === 1 && !state.isSuccess
                ? t(text.confirm)
                : `${t(text.confirm)} (${formatTaka(p.amount)})`}
          </Button>
        ))}
      {canChoose && change?.kind === "down" && changed?.choice && (
        <Button
          size="small"
          className={CASH_BUTTON}
          disabled={capture.isPending}
          onClick={() =>
            confirm(
              { id: due[0]!.id, amount: change.lower },
              { title: changed.choice!.ask, help: changed.choice!.askHelp },
            )
          }
        >
          {t(changed.choice.lower)}
        </Button>
      )}
      {!!cash?.give_up && <GiveUpDelivery orderId={order.id} amount={cash.give_up} />}
    </div>
  );
}

/**
 * Money the customer paid before the delivery (issue 1921): what was recorded, and recording it until
 * the parcel leaves. The server knows when that is.
 */
function AdvanceSection({ data, canEdit }: { data: Loaded; canEdit: boolean }) {
  const { lang, t } = useLang();
  const prompt = usePrompt();
  const qc = useQueryClient();
  const id = data.order.id;
  const [typed, setTyped] = useState("");
  const [wrong, setWrong] = useState(false);
  // Under Medusa's own order key: read again after a parcel, an edit or a payment.
  const q = useQuery({
    queryKey: ["orders", "detail", id, "advance"],
    queryFn: () => apiGet<{ advance: Advance | null }>(`/admin/orders/${id}/advance`),
  });
  const save = useMutation({
    mutationFn: (body: { amount: number; open: number }) =>
      apiPost(`/admin/orders/${id}/advance`, body),
    onSuccess: () => {
      toast.success(t({ en: "Advance recorded", bn: "অগ্রিম রেকর্ড হয়েছে" }));
      setTyped("");
    },
    onError: (e) => toast.error(t(errorText(e))),
    // Also after an error: the amounts may be others now.
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["orders"] });
    },
  });
  const advance = q.data?.advance;
  if (!advance) return null;
  const { open, received, packed, delivered, refunded } = advance;
  const form = advance.can && canEdit && open > 0;
  if (!form && received <= 0) return null;
  const x = formatTaka(received);
  const recorded: Pair = { en: `Advance recorded: ${x}.`, bn: `অগ্রিম রেকর্ড হয়েছে: ${x}।` };
  if (refunded) {
    recorded.en +=
      " Some or all of the online payment was given back: ask the Owner how much is left to collect.";
    recorded.bn +=
      " অনলাইন পেমেন্টের কিছু বা পুরো টাকা ফেরত দেওয়া হয়েছে: আর কত টাকা নিতে হবে, মালিককে জিজ্ঞেস করুন।";
  } else if (!delivered) {
    const r = formatTaka(open);
    recorded.en +=
      open > 0
        ? ` Left to collect at the delivery: ${r}.`
        : " Nothing is left to collect at the delivery.";
    recorded.bn +=
      open > 0 ? ` ডেলিভারির সময় নেওয়া বাকি: ${r}।` : " ডেলিভারির সময় আর কোনো টাকা নিতে হবে না।";
  }
  const limit: Pair = {
    en: `Write a whole amount from ৳1 to ${formatTaka(open)}.`,
    bn: `৳1 থেকে ${formatTaka(open)} পর্যন্ত পূর্ণ টাকার অঙ্ক লিখুন।`,
  };
  async function confirm() {
    const amount = takaTyped(typed);
    const ok = amount !== null && amount >= 1 && amount <= open;
    setWrong(!ok);
    if (!ok) return;
    const [a, rest] = [formatTaka(amount), formatTaka(open - amount)];
    const sure = await prompt({
      variant: "confirmation",
      title: t({ en: `Record ${a} as an advance?`, bn: `${a} অগ্রিম হিসেবে রেকর্ড করবেন?` }),
      description: t({
        en: `Confirm only when the customer paid ${a} before the delivery and the shop has the money. ${amount < open ? `${rest} is then left to collect at the delivery.` : "Nothing is then left to collect at the delivery."} This cannot be undone here.`,
        bn: `গ্রাহক ডেলিভারির আগে ${a} দিয়ে থাকলে এবং দোকান সেই টাকা পেলে তবেই কনফার্ম করুন। ${amount < open ? `এরপর ডেলিভারির সময় ${rest} নেওয়া বাকি থাকবে।` : "এরপর ডেলিভারির সময় আর কোনো টাকা নিতে হবে না।"} এখান থেকে আর বদলানো যাবে না।`,
      }),
      confirmText: t({ en: "Record an advance", bn: "অগ্রিম রেকর্ড করুন" }),
      cancelText: t({ en: "Cancel", bn: "বাতিল" }),
    });
    if (sure) save.mutate({ amount, open });
  }
  return (
    <div lang={lang} className="flex flex-col gap-y-2 px-6 py-4">
      <Text weight="plus">{t({ en: "Advance payment", bn: "অগ্রিম পেমেন্ট" })}</Text>
      {received > 0 && <Text size="small">{t(recorded)}</Text>}
      {packed && advance.can && canEdit && (
        <Help
          en="A parcel is already packed. After you record the advance, print its label again: a label printed before still shows the full amount. If you already booked it on the courier's website, correct the amount there too, otherwise the courier collects the full amount."
          bn="পার্সেল আগেই প্যাক করা হয়েছে। অগ্রিম রেকর্ড করার পর লেবেলটি আবার প্রিন্ট করুন: আগে প্রিন্ট করা লেবেলে পুরো টাকা লেখা আছে। কুরিয়ারের ওয়েবসাইটে আগেই বুক করে থাকলে সেখানেও টাকার অঙ্ক ঠিক করুন, নইলে কুরিয়ার পুরো টাকা নেবে।"
        />
      )}
      {form && (
        <>
          <Help
            en="Only for money the customer paid before the delivery. Do not record cash collected at the door here: use “Cash received” after the delivery. Only the rest is then collected at the delivery."
            bn="শুধু সেই টাকার জন্য, যা গ্রাহক ডেলিভারির আগেই দিয়েছেন। ডেলিভারির সময় নেওয়া ক্যাশ এখানে রেকর্ড করবেন না: ডেলিভারির পরে “ক্যাশ পেয়েছি” ব্যবহার করুন। অগ্রিম রেকর্ড করলে ডেলিভারির সময় শুধু বাকি টাকা নেওয়া হবে।"
          />
          <Label size="xsmall" htmlFor="advance-amount">
            {t({ en: "Advance received (৳)", bn: "অগ্রিম কত টাকা পেয়েছেন (৳)" })}
          </Label>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              id="advance-amount"
              size="small"
              className="w-40"
              inputMode="numeric"
              autoComplete="off"
              aria-invalid={wrong}
              aria-describedby={wrong ? "advance-wrong" : undefined}
              value={typed}
              onChange={(e) => {
                setTyped(e.target.value);
                setWrong(false);
              }}
            />
            <Button
              size="small"
              variant="secondary"
              disabled={!typed.trim() || save.isPending || q.isFetching}
              onClick={confirm}
            >
              {t({ en: "Record an advance", bn: "অগ্রিম রেকর্ড করুন" })}
            </Button>
          </div>
          {wrong && (
            <Text id="advance-wrong" size="small" className="text-ui-fg-error" role="alert">
              {t(limit)}
            </Text>
          )}
        </>
      )}
    </div>
  );
}

function PickupSection({ data, canEdit }: { data: Loaded; canEdit: boolean }) {
  const { lang, t } = useLang();
  const ready = pickupReady(data.order.metadata);
  const save = useSaveMetadata(data.order.id, {
    en: "Pickup status saved",
    bn: "পিকআপের স্ট্যাটাস সেভ হয়েছে",
  });
  return (
    <div lang={lang} className="flex flex-col gap-y-2 px-6 py-4">
      <div className="flex items-center justify-between">
        <Label htmlFor="pickup-ready">
          {t({ en: "Ready for pickup at the showroom", bn: "শোরুম থেকে নেওয়ার জন্য প্রস্তুত" })}
        </Label>
        <Switch
          className="shrink-0"
          id="pickup-ready"
          checked={!!ready}
          disabled={!canEdit || save.isPending}
          onCheckedChange={(on) =>
            save.mutate(withPickupReady(on ? { at: new Date().toISOString(), by: data.me } : null))
          }
        />
      </div>
      {ready ? (
        <Help
          en={`Marked ready ${shortDate(ready.at, "en")} by ${ready.by}.`}
          bn={`${shortDate(ready.at, "bn")}-এ ${ready.by} প্রস্তুত বলে মার্ক করেছেন।`}
        />
      ) : (
        <Help
          en="Switch on when the order is packed and waiting at the counter."
          bn="অর্ডার প্যাক করে কাউন্টারে রাখা হলে চালু করুন।"
        />
      )}
    </div>
  );
}

/**
 * Delivery timeline (issue 789): packed and the estimated delivery day, which the customer sees on
 * their order and on the tracking page. "Out for delivery" is entered on the parcel (issue 483); an
 * older order's own mark is still shown and can be cleared. The server sets the times and refuses
 * changes once the order is cancelled or delivered; `orders.fulfil`, like shipping.
 */
function TimelineSection({
  data,
  status,
  canFulfil,
}: {
  data: Loaded;
  status: string | undefined;
  canFulfil: boolean;
}) {
  const { lang, t } = useLang();
  const { order } = data;
  const m = milestones(order.metadata);
  const closed = timelineClosed(status, order.fulfillments);
  const [eta, setEta] = useState(m.eta ?? "");
  useEffect(() => setEta(m.eta ?? ""), [m.eta]);
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: (body: { packed?: boolean; out_for_delivery?: false; eta?: string | null }) =>
      apiPost(`/admin/orders/${order.id}/tracking`, body),
    onSuccess: () => {
      toast.success(t({ en: "Delivery timeline saved", bn: "ডেলিভারি টাইমলাইন সেভ হয়েছে" }));
      qc.invalidateQueries({ queryKey: orderCardKey(order.id, "helper") });
      qc.invalidateQueries({ queryKey: ["orders", "detail", order.id, "parcel-events"] });
    },
    onError: (e) => toast.error(t(errorText(e))),
  });
  const disabled = !canFulfil || closed || save.isPending;
  const step = (
    id: string,
    label: Pair,
    at: string | null,
    flag: "packed" | "out_for_delivery",
  ) => (
    <div className="flex flex-col gap-y-1">
      <div className="flex items-center justify-between">
        <Label htmlFor={id}>{t(label)}</Label>
        <Switch
          className="shrink-0"
          id={id}
          checked={!!at}
          disabled={disabled}
          onCheckedChange={(on) =>
            save.mutate(flag === "packed" ? { packed: on } : { [flag]: false })
          }
        />
      </div>
      {at && (
        <Text size="small" className="text-ui-fg-subtle">
          {shortDate(at, lang)}
        </Text>
      )}
    </div>
  );
  return (
    <div lang={lang} className="flex flex-col gap-y-3 px-6 py-4">
      <Text weight="plus">{t({ en: "Delivery timeline", bn: "ডেলিভারি টাইমলাইন" })}</Text>
      {step("timeline-packed", { en: "Packed", bn: "প্যাক করা হয়েছে" }, m.packed_at, "packed")}
      {m.out_for_delivery_at &&
        step(
          "timeline-out",
          { en: "Out for delivery", bn: "ডেলিভারি দিতে বের হয়েছে" },
          m.out_for_delivery_at,
          "out_for_delivery",
        )}
      <div className="flex flex-col gap-y-1">
        <Label htmlFor="timeline-eta">
          {t({ en: "Estimated delivery date", bn: "আনুমানিক ডেলিভারির তারিখ" })}
        </Label>
        <div className="flex items-center gap-x-2">
          <Input
            id="timeline-eta"
            type="date"
            size="small"
            min={dhakaToday()}
            value={eta}
            disabled={disabled}
            onChange={(e) => setEta(e.target.value)}
          />
          <Button
            size="small"
            variant="secondary"
            disabled={disabled || !eta || eta === m.eta}
            onClick={() => save.mutate({ eta })}
          >
            {t({ en: "Save", bn: "সেভ" })}
          </Button>
          {m.eta && (
            <Button
              size="small"
              variant="transparent"
              disabled={disabled}
              onClick={() => save.mutate({ eta: null })}
            >
              {t({ en: "Clear", bn: "মুছুন" })}
            </Button>
          )}
        </div>
        {m.eta && (
          <Text size="small" className="text-ui-fg-subtle">
            {t({
              en: `Customer sees: “Estimated delivery: ${etaText(m.eta, "en")}”`,
              bn: `গ্রাহক দেখবেন: “আনুমানিক ডেলিভারি: ${etaText(m.eta, "bn")}”`,
            })}
          </Text>
        )}
      </div>
      {closed ? (
        <Help
          en="This order is cancelled or delivered, so its timeline is final."
          bn="অর্ডারটি বাতিল বা ডেলিভারি হয়ে গেছে, তাই টাইমলাইন আর বদলানো যাবে না।"
        />
      ) : (
        <Help
          en="The customer sees these steps and the date on their order and on Track order. Shipping with the courier form adds the Shipped step."
          bn="গ্রাহক তাঁর অর্ডারে ও ট্র্যাক অর্ডার পেজে এই ধাপগুলো আর তারিখ দেখেন। কুরিয়ার ফর্ম দিয়ে শিপ করলে Shipped ধাপ যোগ হয়।"
        />
      )}
    </div>
  );
}

/** The shopper's checkout note, read-only. React renders it as text, never as HTML. */
/**
 * The customer cancelled the order themselves (issue 1554), or, paid online, asked to: who (a
 * signed-in customer or a guest through order lookup), when, and their reason.
 */
function CustomerCancelSection({ data }: { data: NonNullable<ReturnType<typeof customerCancel>> }) {
  const { lang, t } = useLang();
  const asked = data.outcome === "requested";
  return (
    <div lang={lang} className="flex flex-col gap-y-1 px-6 py-4" data-testid="customer-cancel">
      <div className="flex items-center justify-between gap-2">
        <Text weight="plus">
          {asked
            ? t({ en: "Customer asks to cancel", bn: "গ্রাহক বাতিল করতে চান" })
            : t({ en: "Cancelled by the customer", bn: "গ্রাহক বাতিল করেছেন" })}
        </Text>
        <Badge size="2xsmall" color={asked ? "orange" : "red"}>
          {data.by === "guest"
            ? t({ en: "Guest (order lookup)", bn: "গেস্ট (অর্ডার খোঁজা)" })
            : t({ en: "Signed in", bn: "লগইন করা" })}
        </Badge>
      </div>
      <Text size="small" className="text-ui-fg-subtle">
        {shortDate(data.at, lang)}
      </Text>
      <Text size="small" className="whitespace-pre-wrap break-words">
        {data.reason ?? t({ en: "No reason given.", bn: "কোনো কারণ দেননি।" })}
      </Text>
      {asked ? (
        <Help
          en="Paid online, so it was not cancelled. Call the customer, then refund the payment, then cancel the order."
          bn="অনলাইনে পেমেন্ট হয়েছে, তাই বাতিল হয়নি। গ্রাহককে কল করুন, তারপর পেমেন্ট রিফান্ড করুন, তারপর অর্ডার বাতিল করুন।"
        />
      ) : (
        <Help
          en="Cancelled from the order page before packing. The stock is back on sale; do not pack or send it."
          bn="প্যাক করার আগে অর্ডার পেজ থেকে বাতিল করা হয়েছে। স্টক আবার বিক্রির জন্য ফিরেছে; প্যাক বা পাঠাবেন না।"
        />
      )}
    </div>
  );
}

function CustomerNoteSection({ note }: { note: string }) {
  const { lang, t } = useLang();
  return (
    <div lang={lang} className="flex flex-col gap-y-1 px-6 py-4">
      <Text weight="plus">{t({ en: "Customer's note", bn: "গ্রাহকের নোট" })}</Text>
      <Text size="small" className="whitespace-pre-wrap break-words">
        {note}
      </Text>
      <Help en="Written by the customer at checkout." bn="চেকআউটের সময় গ্রাহক লিখেছেন।" />
    </div>
  );
}

/** Locks the customer asked for that were not enough in stock: the shop said it calls about them. */
function MissingLocksSection({ locks }: { locks: ReturnType<typeof missingLocks> }) {
  const { lang, t } = useLang();
  return (
    <div lang={lang} className="flex flex-col gap-y-1 px-6 py-4" data-testid="missing-locks">
      <Text weight="plus">
        {t({
          en: "Call the customer: not enough locks in stock",
          bn: "গ্রাহককে কল করুন: লক যথেষ্ট স্টকে ছিল না",
        })}
      </Text>
      <ul>
        {locks.map((l, i) => (
          <li key={i}>
            <Text size="small" className="break-words">
              {l.quantity} × {l.title}
            </Text>
          </li>
        ))}
      </ul>
      <Help
        en="The customer also wanted what is listed above, but there was not enough in stock. It is not in the order and not paid for. Call the customer about it before you send the order. The number they gave for this call is under Demand, Product requests. It can differ from the number on the order."
        bn="গ্রাহক ওপরের তালিকার লকও চেয়েছিলেন, কিন্তু স্টকে যথেষ্ট ছিল না। এটি অর্ডারে নেই এবং এর দাম নেওয়া হয়নি। অর্ডার পাঠানোর আগে এটি নিয়ে গ্রাহককে কল করুন। এই কলের জন্য গ্রাহক যে নম্বর দিয়েছেন, তা Demand পেজের “পণ্যের অনুরোধ” ট্যাবে আছে। সেটি অর্ডারের নম্বর থেকে আলাদা হতে পারে।"
      />
    </div>
  );
}

/** The installation of the order's builder packages (issue 2106): what the customer was told. */
function InstallationSection({ list }: { list: OrderInstallation[] }) {
  const { lang, t } = useLang();
  return (
    <div lang={lang} className="flex flex-col gap-y-1 px-6 py-4" data-testid="order-installation">
      <Text weight="plus">{t({ en: "Installation", bn: "ইনস্টলেশন" })}</Text>
      <ul className="flex flex-col gap-y-1">
        {list.map((p, i) => (
          <li key={i}>
            <Text size="small" className="break-words text-ui-fg-subtle">
              {t(p.label)}
            </Text>
            <Text size="small">{t(installationText(p))}</Text>
          </li>
        ))}
      </ul>
      <Help
        en="Not in the order total, and not in the cash the courier collects."
        bn="এটি অর্ডারের মোট টাকায় ধরা নেই, কুরিয়ার যে ক্যাশ নেবে তাতেও নেই।"
      />
    </div>
  );
}

/**
 * The online-payment fee (issue 494): one order line without a product, already in the total
 * and paid at the gateway. Staff see what it is, so it is not packed or refunded as an item.
 */
function PaymentFeeSection({ fee, percent }: { fee: number; percent: number }) {
  const { lang, t } = useLang();
  return (
    <div lang={lang} className="flex flex-col gap-y-1 px-6 py-4">
      <div className="flex items-center justify-between">
        <Text weight="plus">
          {t({ en: `Payment fee (${percent}%)`, bn: `পেমেন্ট ফি (${percent}%)` })}
        </Text>
        <Text size="small" weight="plus">
          {formatTaka(fee)}
        </Text>
      </div>
      <Help
        en="The customer's online-payment fee, shown as the item “Payment fee”. It is in the order total and was paid with the gateway. It is no product: leave it out when fulfilling."
        bn="গ্রাহকের অনলাইন পেমেন্ট ফি, “Payment fee” আইটেম হিসেবে দেখায়। এটি অর্ডারের মোটে আছে এবং গেটওয়েতে পরিশোধ হয়েছে। এটি কোনো পণ্য নয়: ফুলফিল করার সময় বাদ দিন।"
      />
    </div>
  );
}

/** Paid online while the last pieces were sold (issue 1820): staff must see it before they pack. */
function StockShortSection({
  orderId,
  missing,
  canEdit,
}: {
  orderId: string;
  missing: ReturnType<typeof stockShort>;
  canEdit: boolean;
}) {
  const { lang, t } = useLang();
  const qc = useQueryClient();
  const prompt = usePrompt();
  const solve = useMutation({
    mutationFn: () => apiPost(`/admin/orders/${orderId}/stock-short/solved`, {}),
    onSuccess: () => {
      toast.success(t({ en: "Marked as solved", bn: "সমাধান হয়েছে বলে মার্ক করা হয়েছে" }));
    },
    onError: (e) => toast.error(t(errorText(e))),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: orderCardKey(orderId, "helper") });
      qc.invalidateQueries({ queryKey: ["order-queue"] });
      qc.invalidateQueries({ queryKey: ["unsettled-payments"] });
    },
  });
  const label = t({ en: "Solved", bn: "সমাধান হয়েছে" });
  async function confirm() {
    const ok = await prompt({
      variant: "confirmation",
      title: t({
        en: "Mark this order as solved?",
        bn: "এই অর্ডারের সমাধান হয়েছে বলে মার্ক করবেন?",
      }),
      description: t({
        en: "Only do this when the products are here or you have agreed on something else with the customer. The customer then no longer reads that we are checking the stock. You cannot undo this.",
        bn: "পণ্য হাতে এলে বা গ্রাহকের সাথে অন্য কোনো সমাধান ঠিক হলে তবেই এটি করুন। এরপর স্টক যাচাইয়ের মেসেজটি গ্রাহক আর দেখবেন না। এটি আর ফেরানো যায় না।",
      }),
      confirmText: label,
      cancelText: t({ en: "Cancel", bn: "বাতিল" }),
    });
    if (ok) solve.mutate();
  }
  return (
    <div role="alert" lang={lang} className="flex flex-col gap-y-1 px-6 py-4">
      <Text weight="plus" className="text-ui-fg-error">
        {t({
          en: "Paid, but not everything was in stock",
          bn: "পেমেন্ট হয়েছে, কিন্তু সব পণ্য স্টকে ছিল না",
        })}
      </Text>
      <ul>
        {missing.map((m) => (
          <li key={m.title}>
            <Text size="small">
              {m.title}: {t({ en: `${m.short} missing`, bn: `${m.short}টি কম পড়েছে` })}
            </Text>
          </li>
        ))}
      </ul>
      <Help
        en="This was the stock when the order was placed. Get the missing products, or call the customer to agree on something else. Nothing is refunded by itself."
        bn="এটি অর্ডার দেওয়ার সময়ের স্টক। কম থাকা পণ্য সংগ্রহ করুন, অথবা গ্রাহককে কল করে কথা বলে নিন, এর বদলে কী করা যায়। নিজে থেকে কোনো রিফান্ড হয় না।"
      />
      {canEdit && (
        <>
          <Help
            en="Choose Solved when the products are here or you have agreed on something else with the customer. The customer then no longer reads that we are checking the stock. You cannot undo this."
            bn="পণ্য হাতে এলে বা গ্রাহকের সাথে অন্য কোনো সমাধান ঠিক হলে “সমাধান হয়েছে” চাপুন। এরপর স্টক যাচাইয়ের মেসেজটি গ্রাহক আর দেখবেন না। এটি আর ফেরানো যায় না।"
          />
          <Button
            size="small"
            variant="secondary"
            className="self-start"
            isLoading={solve.isPending}
            onClick={confirm}
          >
            {label}
          </Button>
        </>
      )}
    </div>
  );
}

/** The pieces reserved for this order went to another one, or a count found fewer (issue 2169). */
function WithoutStockSection({ titles }: { titles: string[] }) {
  const { lang, t } = useLang();
  return (
    <div role="alert" lang={lang} className="flex flex-col gap-y-1 px-6 py-4">
      <Text weight="plus" className="text-ui-fg-error">
        {t({ en: "Not enough stock for this order", bn: "এই অর্ডারের জন্য যথেষ্ট স্টক নেই" })}
      </Text>
      <Text size="small">{titles.join(", ")}</Text>
      <Help
        en="Not all pieces reserved for this order are in stock. Another order may have been packed with them. Get the missing products before you pack."
        bn="এই অর্ডারের জন্য রিজার্ভ করা সব পণ্য স্টকে নেই। হয়তো সেগুলো অন্য অর্ডারে চলে গেছে। প্যাক করার আগে কম থাকা পণ্য সংগ্রহ করুন।"
      />
    </div>
  );
}

/** Packing this order takes pieces of another one: staff allow it here, for this order only. */
function UseReservedSection({ orderId }: { orderId: string }) {
  const { lang, t } = useLang();
  const qc = useQueryClient();
  const prompt = usePrompt();
  const use = useMutation({
    mutationFn: () => apiPost(`/admin/orders/${orderId}/use-reserved-pieces`, {}),
    onSuccess: () => {
      toast.success(
        t({
          en: "This order may now use reserved pieces",
          bn: "এই অর্ডারে এখন রিজার্ভ করা পণ্য ব্যবহার করা যাবে",
        }),
      );
    },
    onError: (e) => toast.error(t(errorText(e))),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["orders", "detail", orderId] });
      qc.invalidateQueries({ queryKey: ["order-queue"] });
    },
  });
  const label = t({ en: "Use reserved pieces", bn: "রিজার্ভ করা পণ্য ব্যবহার করুন" });
  async function confirm() {
    const ok = await prompt({
      variant: "confirmation",
      title: t({
        en: "Use pieces reserved for another order?",
        bn: "অন্য অর্ডারের জন্য রিজার্ভ করা পণ্য ব্যবহার করবেন?",
      }),
      description: t({
        en: "This order can then be packed with them. The other order waits for new stock. You cannot undo this.",
        bn: "এরপর রিজার্ভ করা পণ্য দিয়ে এই অর্ডার প্যাক করা যাবে। অন্য অর্ডারটিকে নতুন স্টকের জন্য অপেক্ষা করতে হবে। এটি আর ফেরানো যায় না।",
      }),
      confirmText: label,
      cancelText: t({ en: "Cancel", bn: "বাতিল" }),
    });
    if (ok) use.mutate();
  }
  return (
    <div lang={lang} className="flex flex-col gap-y-2 px-6 py-4">
      <Help
        en="The pieces in stock are reserved for another order, so this order cannot be packed yet."
        bn="স্টকে থাকা পণ্য অন্য অর্ডারের জন্য রিজার্ভ করা আছে, তাই এই অর্ডার এখনো প্যাক করা যাবে না।"
      />
      <Button
        size="small"
        variant="secondary"
        className="self-start"
        isLoading={use.isPending}
        onClick={confirm}
      >
        {label}
      </Button>
    </div>
  );
}

/** First in the widget: staff must see it before they pack. */
function UnfinishedSection() {
  const { lang, t } = useLang();
  return (
    <div role="alert" lang={lang} className="flex flex-col gap-y-1 px-6 py-4">
      <Text weight="plus" className="text-ui-fg-error">
        {t({ en: "This order was not finished", bn: "এই অর্ডারটি সম্পন্ন হয়নি" })}
      </Text>
      <Help
        en="Call the customer before you pack it. They may have ordered again: look for a second order."
        bn="প্যাক করার আগে গ্রাহককে কল করুন। তিনি আবার অর্ডার করে থাকতে পারেন: দ্বিতীয় কোনো অর্ডার আছে কি না দেখুন।"
      />
    </div>
  );
}

/** Paid through a gateway whose refunds the shop does not send: always shown, before staff need it. */
function RefundByHandSection({ payment }: { payment: Loaded["refundsByHand"][number] }) {
  const { lang, t } = useLang();
  const { gateway, reference } = payment;
  return (
    <div lang={lang} className="flex flex-col gap-y-1 px-6 py-4" data-testid="refund-by-hand">
      <Text weight="plus">
        {t({ en: `Refunds: ${gateway}, by hand`, bn: `রিফান্ড: ${gateway}, হাতে` })}
      </Text>
      <Help
        en={`Recording a refund here does not send money. Send it from the ${gateway} merchant panel, order id ${reference}.`}
        bn={`এখানে রিফান্ড রেকর্ড করলে টাকা যায় না। ${gateway} মার্চেন্ট প্যানেল থেকে পাঠান, অর্ডার আইডি ${reference}।`}
      />
    </div>
  );
}

/** Paid online, and ordered with another payment: staff decide in the box on the order queue. */
function UnsettledSection({ amount }: { amount: number }) {
  const { lang, t } = useLang();
  const taka = formatTakaExact(amount);
  return (
    <div lang={lang} className="flex flex-col gap-y-1 px-6 py-4" data-testid="unsettled-payment">
      <Text weight="plus" className="text-ui-fg-error">
        {t({
          en: `An online payment of ${taka} is not counted for this order. Decide on the order queue page before you send the parcel.`,
          bn: `${taka} অনলাইন পেমেন্ট এই অর্ডারে ধরা হয়নি। পার্সেল পাঠানোর আগে অর্ডার কিউ পেজে ঠিক করুন।`,
        })}
      </Text>
      <Link to="/order-queue" className="text-ui-fg-interactive-hover hover:underline">
        {t({ en: "Go to the order queue page", bn: "অর্ডার কিউ পেজে যান" })}
      </Link>
    </div>
  );
}

/** More came in than the order costs (issue 2522). Medusa's own badge can say "Captured" then. */
function PaidTooMuchSection({ amount }: { amount: number }) {
  const { lang, t } = useLang();
  const taka = formatTakaExact(amount);
  return (
    <div lang={lang} className="px-6 py-4" data-testid="paid-too-much">
      <Text weight="plus">
        {t({
          en: `The customer has paid ${taka} more than the order's total. Nothing is refunded by itself. Tell the Owner, who decides what to do with the extra money.`,
          bn: `গ্রাহক অর্ডারের মোট টাকার চেয়ে ${taka} বেশি দিয়েছেন। কোনো টাকা নিজে থেকে রিফান্ড হয় না। মালিককে জানান: বাড়তি টাকার কী হবে, তা তিনি ঠিক করবেন।`,
        })}
      </Text>
    </div>
  );
}

/**
 * Hides Medusa's own buttons with these labels while the order page is open (hiddenCoreLabels):
 * "Mark as shipped", so the only way to ship is the courier form below, and "Capture payment" for
 * roles that may not record a payment. The page re-renders its buttons, hence the observer. If a
 * label ever changes the button just shows again; the server still refuses.
 */
function useHideCoreButtons(labels: string[]) {
  const key = labels.join("|");
  useEffect(() => {
    if (!key) return;
    const labels = key.split("|");
    const hidden = new Set<HTMLButtonElement>();
    const hide = () => {
      for (const b of document.querySelectorAll<HTMLButtonElement>(
        "button:not([data-courier-ship])",
      )) {
        // Medusa draws some buttons with two texts, one for wide screens and one for phones.
        const texts = [b, ...b.children].map((el) => el.textContent?.trim() ?? "");
        if (hidden.has(b) || !texts.some((text) => labels.includes(text))) continue;
        b.style.display = "none";
        hidden.add(b);
      }
    };
    hide();
    const observer = new MutationObserver(hide);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      // The same button may stay on the page for another order, or after the delivery.
      for (const b of hidden) b.style.display = "";
    };
  }, [key]);
}

/**
 * Order helper (#340, #342, #343 launch parts): the customer's checkout note, COD confirmation
 * call log, internal staff notes (#755), manual courier booking, the delivery timeline (issue 789)
 * and "ready for pickup". Every write goes through server
 * routes, checked by the guard.
 */
const OrderHelperWidget = ({ data: order }: DetailWidgetProps<AdminOrder>) => {
  const { t } = useLang();
  const { me, can } = usePermissions();
  const q = useQuery({
    queryKey: orderCardKey(order.id, "helper"),
    queryFn: () => load(order.id),
    enabled: can("orders.view"),
  });
  const d = q.data;
  useHideCoreButtons(
    hiddenCoreLabels({
      courierForm: !!d && !d.pickup,
      // Until the permissions load nothing is hidden from a role that may capture.
      canMarkPaid: !me || can("payments.mark_paid"),
      cod: !!d?.cod,
      delivered: !!d?.order.fulfillments?.some((f) => f.delivered_at && !f.canceled_at),
    }),
  );
  if (!can("orders.view")) return null;
  const note = d && customerNote(d.order.metadata);
  const cancelled = d && customerCancel(d.order.metadata);
  const locks = order.status !== "canceled" ? missingLocks(order.items) : [];
  const installations = order.status !== "canceled" ? orderInstallations(order.items) : [];
  const missing = d && order.status !== "canceled" ? stockShort(d.order.metadata) : [];
  const fee = withoutPaymentFee(
    (order.items ?? []).map((i) => ({ metadata: i.metadata, total: Number(i.total) })),
  );
  return (
    <Container className="divide-y p-0">
      <PageHeader title={{ en: "Order handling", bn: "অর্ডার হ্যান্ডলিং" }} level="h2" />
      {q.isError && (
        <div className="px-6 py-4">
          <Text size="small" className="text-ui-fg-error">
            {t(errorText(q.error))}
          </Text>
        </div>
      )}
      {d?.unfinished && <UnfinishedSection />}
      {missing.length > 0 && (
        <StockShortSection orderId={order.id} missing={missing} canEdit={can("orders.edit")} />
      )}
      {d && !missing.length && d.packing.without_stock.length > 0 && (
        <WithoutStockSection titles={d.packing.without_stock} />
      )}
      {d?.packing.takes_reserved && can("orders.edit") && <UseReservedSection orderId={order.id} />}
      {cancelled && <CustomerCancelSection data={cancelled} />}
      {!!d?.unsettled && <UnsettledSection amount={d.unsettled} />}
      {!!d?.order.paid_too_much && <PaidTooMuchSection amount={d.order.paid_too_much} />}
      {d?.refundsByHand.map((p) => (
        <RefundByHandSection key={p.reference} payment={p} />
      ))}
      {locks.length > 0 && <MissingLocksSection locks={locks} />}
      {installations.length > 0 && <InstallationSection list={installations} />}
      {note && <CustomerNoteSection note={note} />}
      {fee.fee > 0 && <PaymentFeeSection fee={fee.fee} percent={fee.percent} />}
      {d && d.cod && <CodCallSection data={d} canEdit={can("orders.edit")} />}
      {d && <StaffNotesSection data={d} canEdit={can("orders.edit")} />}
      {d &&
        (d.pickup ? (
          <PickupSection data={d} canEdit={can("orders.edit")} />
        ) : (
          <>
            <CourierSection data={d} canFulfil={can("orders.fulfil")} />
            <ParcelEvents orderId={order.id} canFulfil={can("orders.fulfil")} />
            <TimelineSection data={d} status={order.status} canFulfil={can("orders.fulfil")} />
          </>
        ))}
      {d && d.cod && <AdvanceSection data={d} canEdit={can("payments.mark_paid")} />}
      {d && (d.cod || d.showroom) && (
        <CashSection
          data={d}
          canEdit={can("payments.mark_paid")}
          kind={d.cod ? "cod" : "showroom"}
        />
      )}
    </Container>
  );
};

export const config = defineWidgetConfig({ zone: "order.details.side.before" });

export default OrderHelperWidget;
