import {
  CourierError,
  courierFetch,
  courierId,
  courierReasons,
  isRefusal,
  rawStatus,
  type Area,
  type CourierResponse,
  type CourierStatus,
  type ProviderFactory,
} from "./provider";

/**
 * eCourier Merchant API v5.1 (#480), from eCourier's own document
 * (https://ecourier.com.bd/wp-content/uploads/eCourier_Merchant_API_Document_General_v5.1.pdf):
 * place order, track, packages, cancel order and the city / thana / post code / area lists. Every
 * call is a POST with `API-KEY`, `API-SECRET` and `USER-ID` headers. The document has no webhook,
 * so status is asked for. Errors come as `{errors: [...], response_code}`.
 */
export const ECOURIER_BASE = {
  sandbox: "https://staging.ecourier.com.bd/api",
  live: "https://backoffice.ecourier.com.bd/api",
} as const;

/** What eCourier needs for each parcel and the shop's address does not hold: staff give it. */
export const ECOURIER_DESTINATION = ["city", "thana", "area", "zip"] as const;

/**
 * The statuses of the document's tracking sample → store status. The document lists no status
 * for a failed attempt, a return or a cancellation, so any other wording keeps the last status.
 */
const STATUS: Record<string, CourierStatus> = {
  "initiated api": "packed",
  initiated: "packed",
  "picked up": "handed_to_courier",
  "in source branch": "in_transit",
  "in transit": "in_transit",
  "in destination branch": "in_transit",
  "on the way to delivery": "out_for_delivery",
  delivered: "delivered",
};

export function ecourierStatus(raw: string): CourierStatus | null {
  return STATUS[raw.trim().toLowerCase()] ?? null;
}

/** The newest entry of a parcel's `status` list (`[wording, note, "YYYY-MM-DD HH:mm:ss"]`). */
function latestStatus(list: unknown): string | null {
  if (!Array.isArray(list)) return null;
  let latest: { raw: string; at: string } | null = null;
  for (const entry of list) {
    const raw = Array.isArray(entry) ? rawStatus(entry[0]) : null;
    const at = Array.isArray(entry) && typeof entry[2] === "string" ? entry[2] : "";
    // The sample lists the newest first: an equal or missing time keeps the earlier entry.
    if (raw && (!latest || at > latest.at)) latest = { raw, at };
  }
  return latest?.raw ?? null;
}

export const ecourierProvider: ProviderFactory = (v) => {
  const base = ECOURIER_BASE[v.mode as keyof typeof ECOURIER_BASE];
  if (!base) throw new CourierError("eCourier is switched off.");
  const headers = { "API-KEY": v.api_key!, "API-SECRET": v.api_secret!, "USER-ID": v.user_id! };

  /** One call. `read` calls change nothing at eCourier, so they are tried again after an outage. */
  async function call(path: string, body: unknown, read: boolean): Promise<CourierResponse> {
    const res = await courierFetch(
      "eCourier",
      `${base}${path}`,
      { method: "POST", headers, body },
      { retries: read },
    );
    if (code(res) === 401) {
      throw new CourierError(
        "eCourier did not accept the saved keys. Check them under Settings → Integrations.",
        true,
      );
    }
    return res;
  }
  /**
   * eCourier repeats the HTTP status as `response_code` in the body; the body's is the clearer.
   * Not after a server error: whatever its body says, the outcome is unknown.
   */
  const code = ({ status, body }: CourierResponse) =>
    status < 500 && Number.isInteger(body.response_code) ? (body.response_code as number) : status;
  const failed = (what: string, res: CourierResponse) =>
    new CourierError(
      `eCourier ${what}. ${courierReasons(res.body) || `(HTTP ${res.status})`}`,
      isRefusal(code(res)),
    );
  /** The lists answer `[{name, value}]`, bare or under `message`. */
  async function list(path: string, body: Record<string, string>): Promise<Area[]> {
    const res = await call(path, body, true);
    const rows = Array.isArray(res.body) ? res.body : res.body.message;
    if (code(res) !== 200 || !Array.isArray(rows)) throw failed("gave no list", res);
    return (rows as Record<string, unknown>[]).flatMap((r) => {
      const id = courierId(r?.value);
      const name = rawStatus(r?.name);
      return id && name ? [{ id, name }] : [];
    });
  }
  async function packages(): Promise<Record<string, unknown>[]> {
    const res = await call("/packages", {}, true);
    if (code(res) !== 200 || !Array.isArray(res.body)) throw failed("gave no package list", res);
    return res.body as Record<string, unknown>[];
  }
  const text = (value: string | undefined, name: string) => {
    const t = value?.trim();
    if (!t || t.length > 40) throw new CourierError(`Give ${name} (up to 40 characters).`, true);
    return t;
  };

  return {
    destination: ECOURIER_DESTINATION,

    /** The package list proves the keys, and that the saved package is one of the account's. */
    async check() {
      const list = await packages();
      if (!list.some((p) => p?.package_code === v.package_code)) {
        throw new CourierError(
          `eCourier accepted the keys, but package ${v.package_code} is not one of this account's packages.`,
          true,
        );
      }
    },

    async book(p) {
      if (p.cod_amount <= 0) {
        // The document refuses a price of 0 for COD, the method used below.
        throw new CourierError(
          "eCourier's API books only parcels with an amount to collect. Book this one in the eCourier panel and enter its tracking number by hand.",
          true,
        );
      }
      const d = p.destination ?? {};
      const res = await call(
        "/order-place",
        {
          recipient_name: p.recipient_name.slice(0, 250),
          recipient_mobile: p.recipient_phone,
          recipient_city: text(d.city, "the city"),
          recipient_thana: text(d.thana, "the thana"),
          recipient_area: text(d.area, "the area"),
          recipient_zip: text(d.zip, "the post code"),
          // The document says "not more than 40 characters". Sent longer on purpose: a cut address
          // would misdirect the parcel. The runbook has the sandbox check for it.
          recipient_address: p.recipient_address.slice(0, 250),
          package_code: v.package_code,
          // Our reading: the document says only "Your Product Price", not that it is collected.
          product_price: p.cod_amount,
          payment_method: "COD",
          // eCourier refuses a second order with the same product id and mobile.
          product_id: p.reference.slice(0, 20),
          number_of_item: p.item_quantity,
          comments: p.item_description.slice(0, 255),
          ...(p.declared_value && { actual_product_price: p.declared_value }),
        },
        false,
      );
      const id = courierId(res.body.ID);
      if (code(res) !== 200 || !id) throw failed("did not book the parcel", res);
      return { consignment_id: id, tracking_number: id, raw_status: null };
    },

    async track(ecr) {
      const res = await call("/track", { ecr }, true);
      const found = Array.isArray(res.body.query_data)
        ? (res.body.query_data as Record<string, unknown>[])
        : [];
      // Only the parcel asked for: another one's status must never land on this order.
      const parcel = found.find((q) => q?.REFID === ecr);
      const raw = latestStatus(parcel?.status);
      if (code(res) !== 200 || !raw) {
        // An unknown ID answers 200 with `query_data: "No Data Found"`.
        const why =
          rawStatus(res.body.query_data) ||
          (code(res) === 200 ? "This parcel is not in its answer." : courierReasons(res.body)) ||
          `(HTTP ${res.status})`;
        throw new CourierError(`eCourier gave no status. ${why}`, isRefusal(code(res)));
      }
      return { status: ecourierStatus(raw), raw_status: raw };
    },

    /** eCourier cancels only while the parcel is still "Initiated". */
    async cancel(ecr, reason) {
      const res = await call(
        "/cancel-order",
        { tracking: ecr, comment: reason.slice(0, 255) },
        false,
      );
      const ok = res.body.success === "true" || res.body.success === true;
      if (code(res) !== 200 || !ok) {
        throw new CourierError(
          `eCourier did not cancel the parcel. ${courierReasons(res.body) || `(HTTP ${res.status})`}`,
          // "success: false" on a 2xx is a clear no too; a 5xx never is, whatever its body says.
          isRefusal(code(res)) || (code(res) < 300 && "success" in res.body),
        );
      }
    },

    /**
     * Nothing: cities. `city`: its thanas. `city` and `thana`: their post codes. `postcode`:
     * its areas. These are the names eCourier accepts for a parcel's destination.
     */
    async areas(q) {
      if (q.postcode) return list("/area-list", { postcode: q.postcode });
      if (q.city && q.thana) return list("/postcode-list", { city: q.city, thana: q.thana });
      if (q.city) return list("/thana-list", { city: q.city });
      return list("/city-list", {});
    },

    /** The charge of the saved package, or of `package_code`. The document names no COD fee. */
    async quote(q) {
      const wanted = q.package_code ?? v.package_code;
      const found = (await packages()).find((p) => p?.package_code === wanted);
      const fee = Number(found?.shipping_charge);
      if (!found || !Number.isFinite(fee)) {
        throw new CourierError(`eCourier has no package ${wanted} for this account.`, true);
      }
      return { delivery_fee: Math.round(fee), cod_fee: null };
    },
  };
};
