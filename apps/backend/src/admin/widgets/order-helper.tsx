import { defineWidgetConfig } from "@medusajs/admin-sdk";
import type { AdminOrder, DetailWidgetProps } from "@medusajs/framework/types";
import {
  Badge,
  Button,
  Container,
  Heading,
  Input,
  Label,
  Select,
  Switch,
  Text,
  Textarea,
  toast,
} from "@medusajs/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Help } from "../components/notices";
import { shortDate } from "../lib/dates";
import {
  COD_OUTCOMES,
  codCalls,
  codStatus,
  COURIERS,
  courierName,
  isCodOrder,
  isPickupOrder,
  pickupReady,
  shipmentBody,
  trackingUrlError,
  waitingForCourier,
  withCodCall,
  withPickupReady,
  type CodOutcome,
  type Fulfillment,
  type Metadata,
} from "../lib/orders";
import { usePermissions } from "../lib/permissions";
import { apiGet, apiPost, errorMessage, isApiMissing } from "../lib/sdk";

type OrderView = {
  id: string;
  metadata: Metadata;
  fulfillments?: Fulfillment[];
  shipping_methods?: { shipping_option_id?: string | null }[];
  payment_collections?: { payment_sessions?: { provider_id: string }[] }[];
};
type Loaded = { order: OrderView; pickup: boolean; cod: boolean; me: string };

const FIELDS =
  "id,metadata,*fulfillments,*fulfillments.items,*fulfillments.labels,*shipping_methods,*payment_collections.payment_sessions";
const OTHER = "__other";

async function load(id: string): Promise<Loaded> {
  const [{ order }, { user }] = await Promise.all([
    apiGet<{ order: OrderView }>(`/admin/orders/${id}`, { fields: FIELDS }),
    apiGet<{ user: { email: string } }>("/admin/users/me"),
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
  return { order, pickup: isPickupOrder(codes), cod: isCodOrder(providers), me: user.email };
}

function useSaveMetadata(orderId: string, okMessage: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (metadata: Record<string, unknown>) =>
      apiPost(`/admin/orders/${orderId}`, { metadata }),
    onSuccess: () => {
      toast.success(okMessage);
      qc.invalidateQueries({ queryKey: ["order-helper", orderId] });
      qc.invalidateQueries({ queryKey: ["orders"] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
}

function CodCallSection({ data, canEdit }: { data: Loaded; canEdit: boolean }) {
  const { order } = data;
  const [outcome, setOutcome] = useState<CodOutcome>("confirmed");
  const [note, setNote] = useState("");
  const qc = useQueryClient();
  const save = useMutation({
    // POST /admin/orders/:id/cod-call stamps staff and time on the server (lead, 3 Dec). Until
    // it is deployed, the call is appended to the order metadata here (interim).
    mutationFn: async () => {
      try {
        await apiPost(`/admin/orders/${order.id}/cod-call`, { outcome, note: note.trim() });
      } catch (err) {
        if (!isApiMissing(err)) throw err;
        await apiPost(`/admin/orders/${order.id}`, {
          metadata: withCodCall(order.metadata, {
            at: new Date().toISOString(),
            by: data.me,
            outcome,
            note: note.trim(),
          }),
        });
      }
    },
    onSuccess: () => {
      toast.success("Call saved");
      setNote("");
      qc.invalidateQueries({ queryKey: ["order-helper", order.id] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const calls = codCalls(order.metadata);
  const status = codStatus(order.metadata);
  return (
    <div className="flex flex-col gap-y-3 px-6 py-4">
      <div className="flex items-center justify-between">
        <Text weight="plus">COD confirmation call</Text>
        {status ? (
          <Badge size="2xsmall" color={COD_OUTCOMES[status].color}>
            {COD_OUTCOMES[status].label.en} · {COD_OUTCOMES[status].label.bn}
          </Badge>
        ) : (
          <Badge size="2xsmall" color="orange">
            Not called yet · এখনো কল করা হয়নি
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
                {shortDate(c.at)} · {c.by} · {COD_OUTCOMES[c.outcome]?.label.en ?? c.outcome}
              </Text>
              {c.note && <Text size="small">{c.note}</Text>}
            </li>
          ))}
        </ul>
      )}
      {canEdit && (
        <div className="flex flex-col gap-y-2">
          <Select value={outcome} onValueChange={(v) => setOutcome(v as CodOutcome)}>
            <Select.Trigger aria-label="Call result">
              <Select.Value />
            </Select.Trigger>
            <Select.Content>
              {(Object.keys(COD_OUTCOMES) as CodOutcome[]).map((k) => (
                <Select.Item key={k} value={k}>
                  {COD_OUTCOMES[k].label.en} · {COD_OUTCOMES[k].label.bn}
                </Select.Item>
              ))}
            </Select.Content>
          </Select>
          <Textarea
            aria-label="Call note"
            rows={2}
            placeholder="Note (only staff see this)"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <div className="flex justify-end">
            <Button size="small" isLoading={save.isPending} onClick={() => save.mutate()}>
              Save call
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function CourierForm({ data, f }: { data: Loaded; f: Fulfillment }) {
  const qc = useQueryClient();
  const [courier, setCourier] = useState<string>(COURIERS[0]);
  const [otherName, setOtherName] = useState("");
  const [tracking, setTracking] = useState("");
  const [url, setUrl] = useState("");
  const name = courier === OTHER ? otherName.trim() : courier;
  const urlError = trackingUrlError(url);
  const ship = useMutation({
    // One core call (orders.fulfil): labels + the courier name for the fulfilment's metadata.
    mutationFn: () =>
      apiPost(
        `/admin/orders/${data.order.id}/fulfillments/${f.id}/shipments`,
        shipmentBody(f, name, tracking, url),
      ),
    onSuccess: () => {
      toast.success("Marked as shipped");
      qc.invalidateQueries({ queryKey: ["order-helper", data.order.id] });
      qc.invalidateQueries({ queryKey: ["orders"] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <div className="flex flex-col gap-y-2 rounded-md border p-3">
      <div className="flex flex-col gap-y-1">
        <Label>Courier · কুরিয়ার</Label>
        <Select value={courier} onValueChange={setCourier}>
          <Select.Trigger aria-label="Courier">
            <Select.Value />
          </Select.Trigger>
          <Select.Content>
            {COURIERS.map((c) => (
              <Select.Item key={c} value={c}>
                {c}
              </Select.Item>
            ))}
            <Select.Item value={OTHER}>Other</Select.Item>
          </Select.Content>
        </Select>
        {courier === OTHER && (
          <Input
            aria-label="Courier name"
            placeholder="Courier name"
            value={otherName}
            onChange={(e) => setOtherName(e.target.value)}
          />
        )}
      </div>
      <div className="flex flex-col gap-y-1">
        <Label htmlFor={`trk-${f.id}`}>Tracking number · ট্র্যাকিং নম্বর</Label>
        <Input id={`trk-${f.id}`} value={tracking} onChange={(e) => setTracking(e.target.value)} />
      </div>
      <div className="flex flex-col gap-y-1">
        <Label htmlFor={`url-${f.id}`}>Tracking link (optional)</Label>
        <Input id={`url-${f.id}`} type="url" value={url} onChange={(e) => setUrl(e.target.value)} />
        {urlError && (
          <Text size="xsmall" className="text-ui-fg-error">
            {urlError}
          </Text>
        )}
      </div>
      <div className="flex justify-end">
        <Button
          size="small"
          disabled={!name || !tracking.trim() || !!urlError}
          isLoading={ship.isPending}
          onClick={() => ship.mutate()}
        >
          Mark as shipped
        </Button>
      </div>
    </div>
  );
}

function CourierSection({ data, canFulfil }: { data: Loaded; canFulfil: boolean }) {
  const waiting = waitingForCourier(data.order.fulfillments);
  const shipped = (data.order.fulfillments ?? []).filter((f) => f.shipped_at && !f.canceled_at);
  return (
    <div className="flex flex-col gap-y-3 px-6 py-4">
      <Text weight="plus">Courier booking (manual)</Text>
      <Help
        en="Book on the courier's website, then enter the tracking number here. The customer gets the shipped email."
        bn="কুরিয়ারের ওয়েবসাইটে বুক করুন, তারপর এখানে ট্র্যাকিং নম্বর দিন। গ্রাহক পাঠানোর ইমেইল পাবেন।"
      />
      {shipped.flatMap((f) =>
        (f.labels ?? []).map((l) => (
          <Text key={`${f.id}-${l.tracking_number}`} size="small">
            Shipped · {courierName(f) ?? "Courier"} · {l.tracking_number}
            {l.tracking_url && (
              <>
                {" · "}
                <a
                  href={l.tracking_url}
                  target="_blank"
                  rel="noreferrer"
                  className="text-ui-fg-interactive"
                >
                  Track
                </a>
              </>
            )}
          </Text>
        )),
      )}
      {canFulfil && waiting.map((f) => <CourierForm key={f.id} data={data} f={f} />)}
      {canFulfil && waiting.length === 0 && shipped.length === 0 && (
        <Help
          en="First create the fulfilment (Fulfill items) above, then book the courier."
          bn="আগে ওপরে পণ্য প্যাক (Fulfill items) করুন, তারপর কুরিয়ার বুক করুন।"
        />
      )}
    </div>
  );
}

function PickupSection({ data, canEdit }: { data: Loaded; canEdit: boolean }) {
  const ready = pickupReady(data.order.metadata);
  const save = useSaveMetadata(data.order.id, "Pickup status saved");
  return (
    <div className="flex flex-col gap-y-2 px-6 py-4">
      <div className="flex items-center justify-between">
        <Label htmlFor="pickup-ready">Ready for pickup at the showroom</Label>
        <Switch
          id="pickup-ready"
          checked={!!ready}
          disabled={!canEdit || save.isPending}
          onCheckedChange={(on) =>
            save.mutate(
              withPickupReady(
                data.order.metadata,
                on ? { at: new Date().toISOString(), by: data.me } : null,
              ),
            )
          }
        />
      </div>
      <Help
        en={
          ready
            ? `Marked ready ${shortDate(ready.at)} by ${ready.by}.`
            : "Switch on when the order is packed and waiting at the counter."
        }
        bn="অর্ডার প্যাক হয়ে কাউন্টারে অপেক্ষা করলে চালু করুন।"
      />
    </div>
  );
}

/**
 * Order helper (#340, #342, #343 launch parts): COD confirmation call log, manual courier booking
 * and "ready for pickup". Every write goes through core Medusa order routes, checked by the guard.
 */
const OrderHelperWidget = ({ data: order }: DetailWidgetProps<AdminOrder>) => {
  const { can } = usePermissions();
  const q = useQuery({
    queryKey: ["order-helper", order.id],
    queryFn: () => load(order.id),
    enabled: can("orders.view"),
  });
  if (!can("orders.view") || !q.data) return null;
  const d = q.data;
  return (
    <Container className="divide-y p-0">
      <div className="px-6 py-4">
        <Heading level="h2">Order handling · অর্ডার পরিচালনা</Heading>
      </div>
      {d.cod && <CodCallSection data={d} canEdit={can("orders.edit")} />}
      {d.pickup ? (
        <PickupSection data={d} canEdit={can("orders.edit")} />
      ) : (
        <CourierSection data={d} canFulfil={can("orders.fulfil")} />
      )}
    </Container>
  );
};

export const config = defineWidgetConfig({ zone: "order.details.side.before" });

export default OrderHelperWidget;
