import {
  CourierError,
  courierFetch,
  courierReasons,
  type CourierResponse,
  type CourierStatus,
  type ProviderFactory,
} from "./provider";

/**
 * Pathao Courier Merchant API (#468), from Pathao's own developer page
 * (https://merchant.pathao.com/courier/developer-api): issue-token, create order, order info.
 * City, zone and area are optional for Bangladesh: Pathao works them out from the address.
 * Status comes from "Get Order Short Info" (the status job asks). Pathao's webhook is not used:
 * its `X-PATHAO-Signature` header carries the shared secret itself, not a signature of the body.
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

  return {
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
      if (status !== 200 || typeof data.consignment_id !== "string" || !data.consignment_id) {
        throw new CourierError(
          `Pathao did not book the parcel. ${courierReasons(body) || `(HTTP ${status})`}`,
        );
      }
      return {
        consignment_id: data.consignment_id,
        tracking_number: data.consignment_id,
        raw_status: typeof data.order_status === "string" ? data.order_status : null,
      };
    },

    async track(consignmentId) {
      const { status, body } = await call(
        "GET",
        `/aladdin/api/v1/orders/${encodeURIComponent(consignmentId)}/info`,
      );
      const data = (body.data ?? {}) as Record<string, unknown>;
      const raw = data.order_status_slug ?? data.order_status;
      if (status !== 200 || typeof raw !== "string" || !raw) {
        throw new CourierError(
          `Pathao gave no status. ${courierReasons(body) || `(HTTP ${status})`}`,
        );
      }
      return { status: pathaoStatus(raw), raw_status: raw };
    },
  };
};
