import {
  CourierError,
  courierFetch,
  courierId,
  courierReasons,
  isRefusal,
  rawStatus,
  type CourierStatus,
  type ProviderFactory,
} from "./provider";

/**
 * Steadfast Courier API v1 (#471), from Steadfast's own API document
 * (https://docs.google.com/document/d/e/2PACX-1vTi0sTyR353xu1AK0nR8E_WKe5onCkUXGEf8ch8uoJy9qxGfgGnboSIkNosjQ0OOdXkJhgGuAsWxnIh/pub):
 * `create_order`, `status_by_cid` and `get_balance` (the harmless call behind "Test connection"),
 * with the `Api-Key` and `Secret-Key` headers. The document has no test environment, no webhook,
 * no cancel and no price call, so status comes from the status job and a parcel is cancelled on
 * Steadfast's website.
 */
export const STEADFAST_BASE = "https://portal.packzy.com/api/v1";

/**
 * Steadfast delivery statuses → store status. The "…_approval_pending", "partial_delivered" and
 * "unknown" statuses are left for staff to read: they keep the last store status.
 */
const STATUS: Record<string, CourierStatus> = {
  in_review: "packed",
  pending: "in_transit",
  hold: "failed_attempt",
  delivered: "delivered",
  cancelled: "cancelled",
};

export function steadfastStatus(raw: string): CourierStatus | null {
  return STATUS[raw.trim().toLowerCase()] ?? null;
}

export const steadfastProvider: ProviderFactory = (v) => {
  if (v.mode !== "live") throw new CourierError("Steadfast is switched off.");
  const headers = { "Api-Key": v.api_key!, "Secret-Key": v.secret_key! };

  return {
    async check() {
      const { status, body } = await courierFetch(
        "Steadfast",
        `${STEADFAST_BASE}/get_balance`,
        { method: "GET", headers },
        { retries: true },
      );
      if (status === 401 || status === 403) {
        throw new CourierError(
          "Steadfast did not accept the saved keys. Check them under Settings → Integrations.",
          true,
        );
      }
      if (status !== 200 || body.current_balance === undefined) {
        throw new CourierError(
          `Steadfast did not answer the test. ${courierReasons(body) || `(HTTP ${status})`}`,
        );
      }
    },

    async book(p) {
      const { status, body } = await courierFetch("Steadfast", `${STEADFAST_BASE}/create_order`, {
        method: "POST",
        headers,
        body: {
          invoice: p.reference,
          recipient_name: p.recipient_name.slice(0, 100),
          recipient_phone: p.recipient_phone,
          recipient_address: p.recipient_address.slice(0, 250),
          cod_amount: p.cod_amount,
          item_description: p.item_description.slice(0, 200),
        },
      });
      const c = (body.consignment ?? {}) as Record<string, unknown>;
      if (status === 401 || status === 403) {
        throw new CourierError(
          "Steadfast did not accept the saved keys. Check them under Settings → Integrations.",
          true,
        );
      }
      const id = courierId(c.consignment_id);
      const tracking = courierId(c.tracking_code);
      if (status !== 200 || !id || !tracking) {
        throw new CourierError(
          `Steadfast did not book the parcel. ${courierReasons(body) || `(HTTP ${status})`}`,
          isRefusal(status),
        );
      }
      return { consignment_id: id, tracking_number: tracking, raw_status: rawStatus(c.status) };
    },

    async track(consignmentId) {
      const { status, body } = await courierFetch(
        "Steadfast",
        `${STEADFAST_BASE}/status_by_cid/${encodeURIComponent(consignmentId)}`,
        { method: "GET", headers },
        { retries: true },
      );
      const raw = rawStatus(body.delivery_status);
      if (status !== 200 || !raw) {
        throw new CourierError(
          `Steadfast gave no status. ${courierReasons(body) || `(HTTP ${status})`}`,
        );
      }
      return { status: steadfastStatus(raw), raw_status: raw };
    },
  };
};
