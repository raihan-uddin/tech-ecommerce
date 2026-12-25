import { ECOURIER_BASE } from "../ecourier";
import { PATHAO_BASE } from "../pathao";
import { REDX_BASE } from "../redx";
import { STEADFAST_BASE } from "../steadfast";

/**
 * A fake Pathao, Steadfast, RedX and eCourier for tests: answers in the shapes of the couriers' own API documents
 * (see pathao.ts and steadfast.ts for the links). No real call is ever made; every value is test
 * data built here, never a real key.
 */
const fake = (...parts: string[]) => ["test", ...parts].join("-");

export const PATHAO_VALUES = {
  mode: "sandbox",
  client_id: fake("client", "id"),
  client_secret: fake("client", "value", "0001"),
  username: "merchant@example.test",
  password: fake("login", "value"),
  store_id: "4321",
};
export const STEADFAST_VALUES = {
  mode: "live",
  api_key: fake("steadfast", "one", "0001"),
  secret_key: fake("steadfast", "two", "0002"),
};
export const PATHAO_WEBHOOK_VALUES = {
  webhook_secret: fake("pathao", "callback", "0003"),
  webhook_header_name: "X-Test-Webhook-Answer",
  webhook_header_value: fake("answer", "0004"),
};
export const REDX_VALUES = {
  mode: "sandbox",
  api_token: fake("redx", "token", "value", "0005"),
  pickup_store_id: "7",
};
export const REDX_WEBHOOK_VALUES = { webhook_token: fake("redx", "callback", "value", "0006") };
export const REDX_TRACKING = "20A312THJDJ8";
export const ECOURIER_VALUES = {
  mode: "sandbox",
  api_key: fake("ecourier", "key", "0007"),
  api_secret: fake("ecourier", "secret", "0008"),
  user_id: "T0001",
  package_code: "#2505",
};
export const ECOURIER_ID = "ECR1030102170392";
export const ECOURIER_DESTINATION_VALUES = {
  city: "Dhaka",
  thana: "Badda",
  area: "Badda",
  zip: "1212",
};
export const PATHAO_TOKEN = fake("access", "value");
export const PATHAO_CONSIGNMENT = "DT010126TESTAB";
export const STEADFAST_CONSIGNMENT = 1424107;
export const STEADFAST_TRACKING = "15BAEB8A";

export type Call = { url: string; method: string; headers: Record<string, string>; body: unknown };

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

/**
 * Installs the fake on `global.fetch`. `state` sets what the couriers answer; `calls` records
 * every courier request. Any other URL goes to `passthrough` (the real fetch in integration tests).
 */
export function fakeCouriers(passthrough?: typeof fetch) {
  const calls: Call[] = [];
  const state = {
    pathaoStatus: "Pending",
    redxStatus: "pickup-pending",
    ecourierStatus: "Initiated",
    steadfastStatus: "in_review",
    /** Answers for the next requests, used before the normal ones (errors, outages). */
    next: [] as (Response | Error)[],
  };
  const spy = jest.spyOn(global, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    if (
      ![
        PATHAO_BASE.sandbox,
        PATHAO_BASE.live,
        STEADFAST_BASE,
        REDX_BASE.sandbox,
        ECOURIER_BASE.sandbox,
      ].some((b) => url.startsWith(b))
    ) {
      if (passthrough) return passthrough(input, init);
      throw new Error(`unexpected request to ${url}`);
    }
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({
      url,
      method: init?.method ?? "GET",
      headers: (init?.headers ?? {}) as Record<string, string>,
      body,
    });
    const forced = state.next.shift();
    if (forced instanceof Error) throw forced;
    if (forced) return forced;

    if (url.startsWith(ECOURIER_BASE.sandbox)) {
      const path = url.slice(ECOURIER_BASE.sandbox.length);
      const names = (...all: string[]) => all.map((n) => ({ name: n, value: n }));
      if (path === "/order-place") {
        return json(200, {
          errors: [],
          response_code: 200,
          message: "Order Submitted",
          ID: ECOURIER_ID,
        });
      }
      if (path === "/track") {
        return json(200, {
          response_code: 200,
          message: "Success",
          query_data: [
            {
              status: [
                [state.ecourierStatus, "Status has been changed", "2026-12-24 12:01:37"],
                ["Initiated", "An order has been made by ecommerce", "2026-12-24 12:00:09"],
              ],
              REFID: ECOURIER_ID,
              product_id: "1042",
              r_area: "Badda",
              paymentmethod: "COD",
            },
          ],
        });
      }
      if (path === "/packages") {
        return json(200, [
          {
            package_name: "SAMEDAY_Inside_120tk",
            package_code: "#2505",
            shipping_charge: "120",
            weight: "Up To 500gm",
            delivery_time: "Same Day(8Hr)",
            coverage_id: "1",
            coverage: "Inside Dhaka",
          },
        ]);
      }
      if (path === "/cancel-order")
        return json(200, { success: "true", message: "Order canceled" });
      if (path === "/city-list") return json(200, names("Dhaka", "Barishal"));
      if (path === "/thana-list") {
        return json(200, { success: true, message: names("Agailjhara", "Babuganj") });
      }
      if (path === "/postcode-list") {
        return json(200, {
          success: true,
          message: [
            { name: "8210(Babuganj)", value: "8210" },
            { name: "8217(Babuganj Bondor)", value: "8217" },
          ],
        });
      }
      if (path === "/area-list") {
        return json(200, { success: true, message: names("Abdullah Bag", "Adorsho Nagor") });
      }
      return json(404, {});
    }
    if (url.startsWith(REDX_BASE.sandbox)) {
      const path = url.slice(REDX_BASE.sandbox.length);
      const method = init?.method ?? "GET";
      if (method === "POST" && path === "/parcel") return json(201, { tracking_id: REDX_TRACKING });
      if (method === "PATCH" && path === "/parcels") {
        return json(200, { success: true, message: "Request Accepted" });
      }
      if (path.startsWith("/parcel/info/")) {
        return json(200, {
          parcel: {
            tracking_id: REDX_TRACKING,
            customer_address: "Test Address",
            delivery_area: "Mirpur DOHS",
            delivery_area_id: 12,
            charge: 60,
            customer_name: "Test Customer",
            customer_phone: "01700000000",
            cash_collection_amount: 5060,
            parcel_weight: 500,
            merchant_invoice_id: "1042",
            status: state.redxStatus,
            delivery_type: "regular",
            value: "5000",
          },
        });
      }
      if (path.startsWith("/areas")) {
        return json(200, {
          areas: [
            { id: 13, name: "Kochukhet", post_code: 1206, division_name: "Dhaka", zone_id: 1 },
            { id: 20, name: "Ibrahimpur", post_code: 1206, division_name: "Dhaka", zone_id: 1 },
          ],
        });
      }
      if (path === "/pickup/stores") {
        return json(200, {
          pickup_stores: [
            { id: 7, name: "Test Pickup Store", address: "Test Address", area_id: 1 },
          ],
        });
      }
      if (path.startsWith("/charge/charge_calculator")) {
        return json(200, { deliveryCharge: 60, codCharge: 0 });
      }
      return json(404, { message: "Not found" });
    }
    if (url.endsWith("/aladdin/api/v1/issue-token")) {
      return json(200, {
        token_type: "Bearer",
        expires_in: 432000,
        access_token: PATHAO_TOKEN,
        refresh_token: fake("refresh", "value"),
      });
    }
    const list = (message: string, rows: object[]) =>
      json(200, { message, type: "success", code: 200, data: { data: rows } });
    if (url.endsWith("/aladdin/api/v1/stores")) {
      return list("Store list fetched.", [
        {
          store_id: 4321,
          store_name: "Test Store 01",
          store_address: "Test address",
          is_active: 1,
        },
      ]);
    }
    if (url.endsWith("/aladdin/api/v1/city-list")) {
      return list("City successfully fetched.", [{ city_id: 1, city_name: "Dhaka" }]);
    }
    if (url.endsWith("/zone-list")) {
      return list("Zone list fetched.", [{ zone_id: 1, zone_name: "Adabor" }]);
    }
    if (url.endsWith("/area-list")) {
      return list("Area list fetched.", [
        { area_id: 1, area_name: "Adabor Road - 01", home_delivery_available: true },
      ]);
    }
    if (url.endsWith("/aladdin/api/v1/merchant/price-plan")) {
      return json(200, {
        message: "price",
        type: "success",
        code: 200,
        data: {
          price: 100,
          discount: 10,
          promo_discount: 0,
          plan_id: 15,
          cod_enabled: 1,
          cod_percentage: 0.01,
          additional_charge: 0,
          final_price: 90,
        },
      });
    }
    if (url.endsWith("/aladdin/api/v1/orders")) {
      return json(200, {
        message: "Order Created Successfully",
        type: "success",
        code: 200,
        data: {
          consignment_id: PATHAO_CONSIGNMENT,
          merchant_order_id: body.merchant_order_id,
          order_status: "Pending",
          delivery_fee: 80,
        },
      });
    }
    if (url.includes("/aladdin/api/v1/orders/")) {
      return json(200, {
        message: "Order info",
        type: "success",
        code: 200,
        data: {
          consignment_id: PATHAO_CONSIGNMENT,
          merchant_order_id: "1",
          order_status: state.pathaoStatus.replaceAll("_", " "),
          order_status_slug: state.pathaoStatus,
          updated_at: "2026-12-04 15:11:40",
          invoice_id: null,
        },
      });
    }
    if (url.endsWith("/create_order")) {
      return json(200, {
        status: 200,
        message: "Consignment has been created successfully.",
        consignment: {
          consignment_id: STEADFAST_CONSIGNMENT,
          invoice: body.invoice,
          tracking_code: STEADFAST_TRACKING,
          recipient_name: body.recipient_name,
          recipient_phone: body.recipient_phone,
          recipient_address: body.recipient_address,
          cod_amount: body.cod_amount,
          status: "in_review",
          note: null,
          created_at: "2026-12-04T09:11:40.000000Z",
          updated_at: "2026-12-04T09:11:40.000000Z",
        },
      });
    }
    if (url.endsWith("/get_balance")) return json(200, { status: 200, current_balance: 0 });
    if (url.includes("/status_by_cid/")) {
      return json(200, { status: 200, delivery_status: state.steadfastStatus });
    }
    return json(404, { message: "Not found" });
  });
  return { calls, state, spy, json };
}
