import {
  CourierError,
  courierFetch,
  courierId,
  courierReasons,
  isRefusal,
  rawStatus,
  sameSecret,
  type CourierResponse,
  type CourierStatus,
  type CourierWebhook,
  type ProviderFactory,
} from "./provider";

/**
 * RedX OpenAPI v1.0.0-beta (#474), from RedX's own developer page
 * (https://redx.com.bd/developer-api/): create parcel, parcel details, update parcel (cancel),
 * areas, pickup stores, charge calculator and the webhook. Every call carries
 * `API-ACCESS-TOKEN: Bearer <token>`; the sandbox has its own host and token. The document
 * shows no error bodies, so any 4xx is a refusal told in RedX's own words where it gives some.
 */
export const REDX_BASE = {
  sandbox: "https://sandbox.redx.com.bd/v1.0.0-beta",
  live: "https://openapi.redx.com.bd/v1.0.0-beta",
} as const;

const DEFAULT_WEIGHT_G = 500;

/**
 * RedX statuses → store status: the list under "Status Updates and Meanings", plus
 * "pickup-pending" (the document's parcel sample) and "cancelled" (what the update call sets).
 * "agent-area-change" and anything else keep the last store status.
 */
const STATUS: Record<string, CourierStatus> = {
  "pickup-pending": "packed",
  "ready-for-delivery": "handed_to_courier", // parcel received from the merchant
  "delivery-in-progress": "out_for_delivery", // dispatched to the rider
  delivered: "delivered",
  paid: "delivered", // the collected amount is paid out: it was delivered
  "agent-hold": "failed_attempt",
  "agent-returning": "returning",
  returned: "returned",
  cancelled: "cancelled",
};

export function redxStatus(raw: string): CourierStatus | null {
  return STATUS[raw.trim().toLowerCase()] ?? null;
}

export const redxProvider: ProviderFactory = (v) => {
  const base = REDX_BASE[v.mode as keyof typeof REDX_BASE];
  if (!base) throw new CourierError("RedX is switched off.");
  const headers = { "API-ACCESS-TOKEN": `Bearer ${v.api_token}` };

  /** One call; a rejected token is named as such (RedX tokens expire). */
  async function call(
    method: "GET" | "POST" | "PATCH",
    path: string,
    body?: unknown,
  ): Promise<CourierResponse> {
    const res = await courierFetch(
      "RedX",
      `${base}${path}`,
      { method, headers, body },
      { retries: method === "GET" },
    );
    if (res.status === 401 || res.status === 403) {
      throw new CourierError(
        "RedX did not accept the saved token (wrong or expired). Check it under Settings → Integrations.",
        true,
      );
    }
    return res;
  }
  const failed = (what: string, { status, body }: CourierResponse) =>
    new CourierError(
      `RedX ${what}. ${courierReasons(body) || `(HTTP ${status})`}`,
      isRefusal(status),
    );
  const number = (value: string | undefined, name: string) => {
    if (!value || !/^\d{1,9}$/.test(value))
      throw new CourierError(`Give ${name} as a number.`, true);
    return value;
  };

  return {
    /** The pickup store list proves the token, and the pickup store ID when one is saved. */
    async check() {
      const res = await call("GET", "/pickup/stores");
      const stores = res.body.pickup_stores;
      if (res.status !== 200 || !Array.isArray(stores))
        throw failed("did not answer the test", res);
      if (
        v.pickup_store_id &&
        !stores.some((s) => String((s as { id?: unknown } | null)?.id) === v.pickup_store_id)
      ) {
        throw new CourierError(
          `RedX accepted the token, but pickup store ID ${v.pickup_store_id} is not one of this account's stores.`,
          true,
        );
      }
    },

    async book(p) {
      const res = await call("POST", "/parcel", {
        customer_name: p.recipient_name.slice(0, 100),
        customer_phone: p.recipient_phone,
        customer_address: p.recipient_address.slice(0, 250),
        merchant_invoice_id: p.reference,
        cash_collection_amount: String(p.cod_amount),
        parcel_weight: Number(v.default_weight_g) || DEFAULT_WEIGHT_G,
        // What RedX pays back if it loses the parcel: the parcel's own worth.
        value: p.declared_value ?? p.cod_amount,
        instruction: p.item_description.slice(0, 200),
        ...(v.pickup_store_id && { pickup_store_id: Number(v.pickup_store_id) }),
      });
      const id = courierId(res.body.tracking_id);
      if (res.status < 200 || res.status > 299 || !id) throw failed("did not book the parcel", res);
      return { consignment_id: id, tracking_number: id, raw_status: null };
    },

    async track(trackingId) {
      const res = await call("GET", `/parcel/info/${encodeURIComponent(trackingId)}`);
      const raw = rawStatus((res.body.parcel as { status?: unknown } | undefined)?.status);
      if (res.status !== 200 || !raw) throw failed("gave no status", res);
      return { status: redxStatus(raw), raw_status: raw };
    },

    async cancel(trackingId, reason) {
      const res = await call("PATCH", "/parcels", {
        entity_type: "parcel-tracking-id",
        entity_id: trackingId,
        update_details: { property_name: "status", new_value: "cancelled", reason },
      });
      if (res.status < 200 || res.status > 299 || res.body.success !== true) {
        throw new CourierError(
          `RedX did not cancel the parcel. ${courierReasons(res.body) || `(HTTP ${res.status})`}`,
          // "success: false" on a 2xx is a clear no too; a 5xx never is, whatever its body says.
          isRefusal(res.status) || (res.status < 300 && res.body.success === false),
        );
      }
    },

    /** Every area, or the areas of one `post_code` or one `district_name`. */
    async areas(q) {
      const query = q.post_code
        ? `?post_code=${number(q.post_code, "post_code")}`
        : q.district_name
          ? `?district_name=${encodeURIComponent(q.district_name)}`
          : "";
      const res = await call("GET", `/areas${query}`);
      if (res.status !== 200 || !Array.isArray(res.body.areas)) throw failed("gave no areas", res);
      return (res.body.areas as Record<string, unknown>[]).flatMap((a) => {
        const id = courierId(a?.id);
        const name = rawStatus(a?.name);
        return id && name ? [{ id, name }] : [];
      });
    },

    /**
     * `delivery_area_id` and `pickup_area_id` (ids from `areas`); `cash_collection_amount` in
     * taka (0 when left out); `weight` in grams (the connector's weight when left out).
     */
    async quote(q) {
      const params = new URLSearchParams({
        delivery_area_id: number(q.delivery_area_id, "delivery_area_id"),
        pickup_area_id: number(q.pickup_area_id, "pickup_area_id"),
        cash_collection_amount: number(q.cash_collection_amount ?? "0", "cash_collection_amount"),
        weight: number(
          q.weight ?? String(Number(v.default_weight_g) || DEFAULT_WEIGHT_G),
          "weight",
        ),
      });
      const res = await call("GET", `/charge/charge_calculator?${params}`);
      const fee = Number(res.body.deliveryCharge);
      if (res.status !== 200 || res.body.deliveryCharge === undefined || !Number.isFinite(fee)) {
        throw failed("gave no price", res);
      }
      return {
        delivery_fee: Math.round(fee),
        cod_fee: Math.round(Number(res.body.codCharge) || 0),
      };
    },
  };
};

/**
 * RedX's webhook (developer page → Webhook). RedX posts to the callback URL the merchant saved
 * and says credentials go in that URL's query (`…/hooks/couriers/redx?token=<token>`), so the
 * token is a connector field of ours, not RedX's API token. The body names the parcel by
 * `tracking_number` and our `invoice_number`.
 */
export const redxWebhook: CourierWebhook = {
  secretField: "webhook_token",
  // Ids, the status and its time. Not the message texts nor anything else RedX may add.
  keep: ["tracking_number", "invoice_number", "status", "timestamp", "delivery_type"],
  authentic: (req, v) => sameSecret(req.query.token, v.webhook_token),
  parcel(body) {
    const consignment_id = courierId(body.tracking_number);
    const reference = courierId(body.invoice_number);
    return consignment_id && reference ? { consignment_id, reference } : null;
  },
};
