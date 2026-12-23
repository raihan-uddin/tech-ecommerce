import {
  CourierError,
  courierFetch,
  courierId,
  courierReasons,
  isRefusal,
  rawStatus,
  sameSecret,
  type Area,
  type CourierResponse,
  type CourierStatus,
  type CourierWebhook,
  type ProviderFactory,
} from "./provider";

/**
 * Pathao Courier Merchant API (#468), from Pathao's own developer page
 * (https://merchant.pathao.com/courier/developer-api): issue-token, create order, order info,
 * stores, city / zone / area lists and the price plan. City, zone and area are optional for
 * Bangladesh: Pathao works them out from the address. The document has no cancel call.
 * Status comes from "Get Order Short Info". Pathao's webhook only makes the store ask sooner
 * (`pathaoWebhook`): its `X-PATHAO-Signature` header carries the shared secret itself, not a
 * signature of the body, so nothing in the webhook is taken as true.
 */
export const PATHAO_BASE = {
  sandbox: "https://courier-api-sandbox.pathao.com",
  live: "https://api-hermes.pathao.com",
} as const;

const NORMAL_DELIVERY = 48;
const PARCEL = 2;

/** Pathao status slugs (lower case) → store status. Anything else keeps the last store status. */
const STATUS: Record<string, CourierStatus> = {
  pending: "packed",
  order_created: "packed",
  order_updated: "packed",
  pickup_requested: "packed",
  assigned_for_pickup: "packed",
  pickup_failed: "packed",
  pickup_cancelled: "cancelled",
  picked: "handed_to_courier",
  at_the_sorting_hub: "in_transit",
  in_transit: "in_transit",
  received_at_last_mile_hub: "at_hub",
  assigned_for_delivery: "out_for_delivery",
  delivered: "delivered",
  delivery_failed: "failed_attempt",
  on_hold: "failed_attempt",
  return: "returning",
  paid_return: "returning",
  return_id_created: "returning",
  return_in_transit: "returning",
  returned_to_merchant: "returned",
};

export function pathaoStatus(raw: string): CourierStatus | null {
  return (
    STATUS[
      raw
        .trim()
        .toLowerCase()
        .replace(/[\s-]+/g, "_")
    ] ?? null
  );
}

/** Access tokens per account, kept in memory until shortly before they expire (5 days). */
const tokens = new Map<string, { token: string; expiresAt: number }>();
export const clearPathaoTokens = () => tokens.clear();

export const pathaoProvider: ProviderFactory = (v) => {
  const base = PATHAO_BASE[v.mode as keyof typeof PATHAO_BASE];
  if (!base) throw new CourierError("Pathao is switched off.");
  const account = `${base}|${v.client_id}|${v.username}`;

  async function token(): Promise<string> {
    const cached = tokens.get(account);
    if (cached && cached.expiresAt > Date.now()) return cached.token;
    const { status, body } = await courierFetch(
      "Pathao",
      `${base}/aladdin/api/v1/issue-token`,
      {
        method: "POST",
        headers: {},
        body: {
          client_id: v.client_id,
          client_secret: v.client_secret,
          grant_type: "password",
          username: v.username,
          password: v.password,
        },
      },
      { retries: true },
    );
    if (status !== 200 || typeof body.access_token !== "string") {
      throw new CourierError(
        "Pathao did not accept the saved keys. Check them under Settings → Integrations.",
        true, // no token, so nothing was booked
      );
    }
    const seconds = Number(body.expires_in) > 0 ? Number(body.expires_in) : 3600;
    tokens.set(account, {
      token: body.access_token,
      expiresAt: Date.now() + (seconds - 60) * 1000,
    });
    return body.access_token;
  }

  /** An authorised call; a rejected token is dropped and the call made once more. */
  async function call(
    method: "GET" | "POST",
    path: string,
    body?: unknown,
  ): Promise<CourierResponse> {
    const send = async () =>
      courierFetch(
        "Pathao",
        `${base}${path}`,
        { method, headers: { authorization: `Bearer ${await token()}` }, body },
        { retries: method === "GET" },
      );
    const res = await send();
    if (res.status !== 401) return res;
    tokens.delete(account);
    return send();
  }

  /** The rows of one of Pathao's lists (`data.data`), or a CourierError with Pathao's reason. */
  async function list(path: string): Promise<Record<string, unknown>[]> {
    const { status, body } = await call("GET", path);
    const rows = (body.data as { data?: unknown } | undefined)?.data;
    if (status !== 200 || !Array.isArray(rows)) {
      throw new CourierError(
        `Pathao gave no list. ${courierReasons(body) || `(HTTP ${status})`}`,
        isRefusal(status),
      );
    }
    return rows.filter((r): r is Record<string, unknown> => !!r && typeof r === "object");
  }
  const places = (rows: Record<string, unknown>[], kind: "city" | "zone" | "area"): Area[] =>
    rows.flatMap((r) => {
      const id = courierId(r[`${kind}_id`]);
      const name = rawStatus(r[`${kind}_name`]);
      return id && name ? [{ id, name }] : [];
    });
  const number = (value: string | undefined, name: string) => {
    if (!value || !/^\d{1,9}$/.test(value))
      throw new CourierError(`Give ${name} as a number.`, true);
    return Number(value);
  };

  return {
    /** A new token proves the keys and the login; the store list proves the store ID. */
    async check() {
      tokens.delete(account);
      const stores = await list("/aladdin/api/v1/stores");
      if (!stores.some((s) => String(s.store_id) === v.store_id)) {
        throw new CourierError(
          `Pathao accepted the keys, but store ID ${v.store_id} is not one of this account's stores.`,
          true,
        );
      }
    },

    /**
     * No query: the cities. `city_id`: its zones. `zone_id`: its areas. The ids are what the
     * price lookup takes.
     */
    async areas(q) {
      if (q.zone_id) {
        return places(
          await list(`/aladdin/api/v1/zones/${number(q.zone_id, "zone_id")}/area-list`),
          "area",
        );
      }
      if (q.city_id) {
        return places(
          await list(`/aladdin/api/v1/cities/${number(q.city_id, "city_id")}/zone-list`),
          "zone",
        );
      }
      return places(await list("/aladdin/api/v1/city-list"), "city");
    },

    /**
     * `recipient_city` and `recipient_zone` (ids from `areas`); `item_weight` in kg (the
     * connector's weight when left out); `cod_amount` in taka to work out the collection fee.
     */
    async quote(q) {
      const { status, body } = await call("POST", "/aladdin/api/v1/merchant/price-plan", {
        store_id: Number(v.store_id),
        item_type: PARCEL,
        delivery_type: NORMAL_DELIVERY,
        item_weight: Number(q.item_weight) || Number(v.default_weight_kg) || 0.5,
        recipient_city: number(q.recipient_city, "recipient_city"),
        recipient_zone: number(q.recipient_zone, "recipient_zone"),
      });
      const data = (body.data ?? {}) as Record<string, unknown>;
      const fee = Number(data.final_price);
      if (status !== 200 || !Number.isFinite(fee)) {
        throw new CourierError(
          `Pathao gave no price. ${courierReasons(body) || `(HTTP ${status})`}`,
          isRefusal(status),
        );
      }
      const share = Number(data.cod_enabled) ? Number(data.cod_percentage) || 0 : 0;
      return {
        delivery_fee: Math.round(fee),
        cod_fee: Math.round((Number(q.cod_amount) || 0) * share),
      };
    },

    async book(p) {
      const { status, body } = await call("POST", "/aladdin/api/v1/orders", {
        store_id: Number(v.store_id),
        merchant_order_id: p.reference,
        recipient_name: p.recipient_name.slice(0, 100),
        recipient_phone: p.recipient_phone,
        recipient_address: p.recipient_address.slice(0, 220),
        delivery_type: NORMAL_DELIVERY,
        item_type: PARCEL,
        item_quantity: p.item_quantity,
        item_weight: Number(v.default_weight_kg) || 0.5,
        item_description: p.item_description.slice(0, 200),
        amount_to_collect: p.cod_amount,
      });
      const data = (body.data ?? {}) as Record<string, unknown>;
      const id = courierId(data.consignment_id);
      if (status !== 200 || !id) {
        throw new CourierError(
          `Pathao did not book the parcel. ${courierReasons(body) || `(HTTP ${status})`}`,
          isRefusal(status),
        );
      }
      return { consignment_id: id, tracking_number: id, raw_status: rawStatus(data.order_status) };
    },

    async track(consignmentId) {
      const { status, body } = await call(
        "GET",
        `/aladdin/api/v1/orders/${encodeURIComponent(consignmentId)}/info`,
      );
      const data = (body.data ?? {}) as Record<string, unknown>;
      const raw = rawStatus(data.order_status_slug ?? data.order_status);
      if (status !== 200 || !raw) {
        throw new CourierError(
          `Pathao gave no status. ${courierReasons(body) || `(HTTP ${status})`}`,
        );
      }
      return { status: pathaoStatus(raw), raw_status: raw };
    },
  };
};

/**
 * Pathao's webhook (Developer API → Webhook Integration). Pathao sends the secret the merchant
 * typed in its panel in `X-PATHAO-Signature`, wants a 202, and checks the answer for the header
 * its panel shows (name and value differ per account, so both are connector fields). Order
 * events carry `consignment_id` and `merchant_order_id`; the integration test and store events
 * do not, and are only answered.
 */
export const pathaoWebhook: CourierWebhook = {
  secretField: "webhook_secret",
  // Ids, the event and its times. Not `reason` (free text) nor anything else Pathao may add.
  keep: ["consignment_id", "merchant_order_id", "event", "updated_at", "timestamp", "store_id"],
  authentic: (req, v) => sameSecret(req.headers["x-pathao-signature"], v.webhook_secret),
  parcel(body) {
    const consignment_id = courierId(body.consignment_id);
    const reference = courierId(body.merchant_order_id);
    return consignment_id && reference ? { consignment_id, reference } : null;
  },
  answer: (v) => ({
    status: 202,
    headers:
      v.webhook_header_name && v.webhook_header_value
        ? { [v.webhook_header_name]: v.webhook_header_value }
        : undefined,
  }),
};
