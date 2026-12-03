import {
  CourierError,
  courierFetch,
  courierReasons,
  type CourierStatus,
  type ProviderFactory,
} from "./provider";

/**
 * Steadfast Courier API v1 (#471), from Steadfast's own API document
 * (https://docs.google.com/document/d/e/2PACX-1vTi0sTyR353xu1AK0nR8E_WKe5onCkUXGEf8ch8uoJy9qxGfgGnboSIkNosjQ0OOdXkJhgGuAsWxnIh/pub):
 * `create_order` and `status_by_cid`, with the `Api-Key` and `Secret-Key` headers. The document
 * has no test environment and no webhook, so status comes from the status job.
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
        );
      }
      if (status !== 200 || !c.consignment_id || typeof c.tracking_code !== "string") {
        throw new CourierError(
          `Steadfast did not book the parcel. ${courierReasons(body) || `(HTTP ${status})`}`,
        );
      }
      return {
        consignment_id: String(c.consignment_id),
        tracking_number: c.tracking_code,
        raw_status: typeof c.status === "string" ? c.status : null,
      };
    },

    async track(consignmentId) {
      const { status, body } = await courierFetch(
        "Steadfast",
        `${STEADFAST_BASE}/status_by_cid/${encodeURIComponent(consignmentId)}`,
        { method: "GET", headers },
        { retries: true },
      );
      const raw = body.delivery_status;
      if (status !== 200 || typeof raw !== "string" || !raw) {
        throw new CourierError(
          `Steadfast gave no status. ${courierReasons(body) || `(HTTP ${status})`}`,
        );
      }
      return { status: steadfastStatus(raw), raw_status: raw };
    },
  };
};
