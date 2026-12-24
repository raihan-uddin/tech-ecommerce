import { z } from "@medusajs/framework/zod";
import { CONNECTORS } from "../../../modules/integrations/catalog";
import { COURIER_PROVIDERS, COURIER_WEBHOOKS } from "../booking";
import { CourierError, sameSecret, type CourierStatus, type Parcel } from "../provider";

/**
 * A made-up courier with every optional call, for the tests of the shared courier code (callback,
 * cancel, bulk booking, lookups, "Test connection"). It talks to nothing: `state` decides what it
 * answers and `calls` records what it was asked. Each real courier has its own tests against a
 * fake of its documented API.
 */
export const FAKE_COURIER = "testcourier";
const fake = (...parts: string[]) => ["test", ...parts].join("-");
export const FAKE_VALUES = {
  mode: "live",
  api_key: fake("courier", "value", "0001"),
  webhook_secret: fake("callback", "value", "0002"),
};

export function installFakeCourier() {
  const state = {
    status: "packed" as CourierStatus,
    /** Set to answer a status check with a wording the store does not know. */
    unknown: null as string | null,
    /** Set to make the next call of that kind fail with the courier's wording. */
    refuse: {} as Partial<Record<"book" | "cancel" | "check", string>>,
    /** While set, a status check and a connection test wait for it (a slow courier). */
    hold: null as Promise<void> | null,
    /** The next booking or cancel ends like this, instead of `refuse`'s clear no. */
    fail: null as CourierError | null,
    /** How long a booking takes. */
    bookMs: 0,
  };
  /** Every parcel the courier was given, in order. */
  const parcels: Parcel[] = [];
  const calls: string[] = [];
  let booked = 0;
  const text = (key: string) => ({
    key,
    label: key,
    label_bn: key,
    schema: z.string().min(1).max(200),
  });
  CONNECTORS[FAKE_COURIER] = {
    name: "Test courier",
    category: "couriers",
    fields: [
      { ...text("mode"), required: true, schema: z.enum(["off", "sandbox", "live"]) },
      { ...text("api_key"), required: true, secret: true },
      { ...text("webhook_secret"), secret: true },
    ],
  };
  const refuse = (kind: "book" | "cancel" | "check") => {
    const reason = state.refuse[kind];
    if (reason) throw new CourierError(reason, true);
    const fail = state.fail;
    state.fail = null;
    if (fail) throw fail;
  };
  COURIER_PROVIDERS[FAKE_COURIER] = (v) => {
    if (v.mode === "off") throw new CourierError("Test courier is switched off.");
    return {
      async book(p) {
        calls.push(`book ${p.reference}`);
        await new Promise((r) => setTimeout(r, state.bookMs));
        refuse("book");
        parcels.push(p);
        const id = `TC${++booked}-${p.reference}`;
        return { consignment_id: id, tracking_number: id, raw_status: "created" };
      },
      async track(id) {
        calls.push(`track ${id}`);
        const status = state.status; // what the courier said when it was asked
        await state.hold;
        if (state.hold !== null) return { status, raw_status: status };
        if (state.unknown) return { status: null, raw_status: state.unknown };
        return { status: state.status, raw_status: state.status };
      },
      async check() {
        calls.push("check");
        await state.hold;
        refuse("check");
      },
      async cancel(id, reason) {
        calls.push(`cancel ${id} ${reason}`);
        refuse("cancel");
      },
      async quote(params) {
        calls.push(`quote ${JSON.stringify(params)}`);
        return { delivery_fee: 60, cod_fee: 10 };
      },
      async areas(params) {
        calls.push(`areas ${JSON.stringify(params)}`);
        return [{ id: "1", name: "Dhanmondi" }];
      },
    };
  };
  COURIER_WEBHOOKS[FAKE_COURIER] = {
    secretField: "webhook_secret",
    keep: ["consignment", "reference", "status"],
    authentic: (req, v) => sameSecret(req.headers["x-test-secret"], v.webhook_secret),
    parcel: (body) =>
      typeof body.consignment === "string" && typeof body.reference === "string"
        ? { consignment_id: body.consignment, reference: body.reference }
        : null,
    answer: () => ({ status: 202, headers: { "x-test-ack": "yes" } }),
  };
  return {
    state,
    calls,
    parcels,
    remove() {
      delete CONNECTORS[FAKE_COURIER];
      delete COURIER_PROVIDERS[FAKE_COURIER];
      delete COURIER_WEBHOOKS[FAKE_COURIER];
    },
  };
}
