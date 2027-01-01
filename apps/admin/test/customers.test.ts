import { describe, expect, it } from "vitest";
import { allowedRoute, isCustomerId, refuse } from "../src/lib/admin-api.ts";
import {
  DEFAULTS,
  actionLabel,
  activityPath,
  addressLines,
  codRisk,
  dhakaDaysAgo,
  emailRecoveryPath,
  customerPath,
  isFiltered,
  listPath,
  nameOf,
  oldAdminCustomerHref,
  orderHref,
  ordersPath,
  pageCount,
  parseParams,
  pastCap,
  quotationsPath,
  recoveryBody,
  recoveryError,
  showsRecovery,
  summaryPath,
  toSearch,
  type Address,
  type Customer,
} from "../src/lib/customers.ts";
import { ApiError } from "../src/lib/api-state.ts";

const CUS = "cus_01JG3Z8Q4W5E6R7T8Y9W0V1C0A";
const parse = (qs: string) => parseParams(new URLSearchParams(qs));
const query = (path: string) => new URLSearchParams(path.split("?")[1]);

describe("the customer routes through the pass-through (issue 422)", () => {
  it("allows the reads the screens use, GET only", () => {
    for (const path of [
      "/admin/customers",
      `/admin/customers/${CUS}`,
      `/admin/customers/${CUS}/summary`,
      "/admin/orders",
      "/admin/quotations",
      "/admin/audit",
    ]) {
      expect(allowedRoute("GET", path), path).not.toBeNull();
      expect(allowedRoute("POST", path), path).toBeNull();
    }
  });

  it("refuses the Owner-only and write routes, and ids that are not a customer's", () => {
    for (const path of [
      `/admin/customers/${CUS}/personal-data`,
      `/admin/customers/${CUS}/open-points`,
      `/admin/customers/${CUS}/addresses`,
      "/admin/customers/export",
      "/admin/customers/prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2B",
      "/admin/audit/export",
      "/admin/quotations/quo_1",
    ]) {
      expect(allowedRoute("GET", path), path).toBeNull();
    }
    expect(allowedRoute("POST", `/admin/customers/${CUS}/erase`)).toBeNull();
    expect(isCustomerId(CUS)).toBe(true);
    expect(isCustomerId("cus_1")).toBe(false);
  });

  it("passes every request the screens make", () => {
    for (const p of [
      listPath({ q: "rahim", kind: "guest", joined: "30d", page: 4 }),
      customerPath(CUS),
      summaryPath(CUS),
      ordersPath(CUS),
      quotationsPath(CUS),
      activityPath(CUS),
    ]) {
      const [path, search = ""] = p.split("?");
      expect(
        refuse({
          method: "GET",
          path: path!,
          search: search ? `?${search}` : "",
          site: "same-origin",
          contentType: null,
          contentLength: null,
        }),
        p,
      ).toBeNull();
    }
  });
});

describe("the list's URL", () => {
  it("reads and writes the state, dropping what it does not know", () => {
    expect(parse("")).toEqual(DEFAULTS);
    // The search text is never read from or written to the URL (names, mobile numbers).
    const p = parse("q=%20Rahim%20&kind=guest&joined=90d&page=3");
    expect(p).toEqual({ q: "", kind: "guest", joined: "90d", page: 3 });
    expect(toSearch({ ...p, q: "01711000001" })).toBe("kind=guest&joined=90d&page=3");
    expect(parse("kind=vip&joined=2y&page=-1")).toEqual(DEFAULTS);
    for (const name of ["toString", "constructor", "__proto__", "hasOwnProperty"]) {
      expect(parse(`joined=${name}`).joined, name).toBe("");
    }
    expect(toSearch(DEFAULTS)).toBe("");
    expect(isFiltered(DEFAULTS)).toBe(false);
    expect(isFiltered({ ...DEFAULTS, page: 2 })).toBe(false);
    expect(isFiltered({ ...DEFAULTS, kind: "account" })).toBe(true);
  });

  it("asks Medusa's list: newest first, 50 a page, guests by has_account, joined since midnight", () => {
    const q = query(listPath(DEFAULTS));
    expect(q.get("order")).toBe("-created_at");
    expect(q.get("limit")).toBe("50");
    expect(q.get("offset")).toBe("0");
    expect(q.has("q")).toBe(false);
    expect(q.has("has_account")).toBe(false);

    // 20:30 UTC on 31 Jan is already 1 Feb in Dhaka: 7 days back is midnight 25 Jan, Dhaka.
    const now = new Date("2027-01-31T20:30:00Z");
    const f = query(listPath({ q: "017", kind: "guest", joined: "7d", page: 2 }, now));
    expect(f.get("q")).toBe("017");
    expect(f.get("has_account")).toBe("false");
    expect(f.get("offset")).toBe("50");
    expect(f.get("created_at[$gte]")).toBe("2027-01-24T18:00:00.000Z");
    expect(dhakaDaysAgo(new Date("2027-01-31T17:59:00Z"), 0).toISOString()).toBe(
      "2027-01-30T18:00:00.000Z",
    );
    expect(query(listPath({ ...DEFAULTS, kind: "account" })).get("has_account")).toBe("true");
  });

  it("pages only as deep as the role may read", () => {
    expect(pageCount(0, true)).toBe(1);
    expect(pageCount(1234, false)).toBe(25);
    expect(pageCount(1234, true)).toBe(4);
    expect(pageCount(120, true)).toBe(3);
    expect(pastCap(4, true)).toBe(false);
    expect(pastCap(5, true)).toBe(true);
    expect(pastCap(50, false)).toBe(false);
  });
});

describe("how a customer reads", () => {
  it("names a customer by name, else the company, else nothing", () => {
    expect(nameOf({ first_name: " Rahim ", last_name: "Ahmed", company_name: "X" })).toBe(
      "Rahim Ahmed",
    );
    expect(nameOf({ first_name: null, last_name: "", company_name: "Karim Traders" })).toBe(
      "Karim Traders",
    );
    expect(nameOf({ first_name: null, last_name: null, company_name: null })).toBeNull();
  });

  it("writes an address as its lines, empty parts left out", () => {
    const a: Address = {
      id: "cuaddr_1",
      address_name: "Home",
      first_name: "Rahim",
      last_name: "Ahmed",
      company: null,
      address_1: "House 12, Road 5",
      address_2: "",
      city: "Mirpur",
      province: "Dhaka",
      postal_code: "1216",
      phone: "01711000000",
      is_default_shipping: true,
      is_default_billing: false,
    };
    expect(addressLines(a)).toEqual([
      "Rahim Ahmed",
      "House 12, Road 5",
      "Mirpur, Dhaka, 1216",
      "01711000000",
    ]);
  });

  it("asks orders, quotations and activity of this customer only", () => {
    expect(query(ordersPath(CUS)).get("customer_id")).toBe(CUS);
    expect(query(ordersPath(CUS)).get("order")).toBe("-created_at");
    expect(query(quotationsPath(CUS)).get("customer_id")).toBe(CUS);
    expect(query(activityPath(CUS)).get("entity_id")).toBe(CUS);
    expect(query(customerPath(CUS)).get("fields")).toContain("*addresses");
  });

  it("links to the old admin on its own host only", () => {
    expect(oldAdminCustomerHref("shop.example.com", CUS)).toBe(
      `https://admin.shop.example.com/app/customers/${CUS}`,
    );
    expect(oldAdminCustomerHref("", CUS)).toBeNull();
    expect(oldAdminCustomerHref("evil.com/x", CUS)).toBeNull();
    expect(oldAdminCustomerHref("a..b", CUS)).toBeNull();
  });

  it("opens an order in the Orders screen's drawer", () => {
    expect(orderHref("order_01JG3Z8Q4W5E6R7T8Y9W0V0001")).toBe(
      "/orders?order=order_01JG3Z8Q4W5E6R7T8Y9W0V0001",
    );
  });

  it("suggests a phone call from two cancelled orders or two returns", () => {
    expect(codRisk({ cancelled_count: 1, returns_count: 1 })).toBe(false);
    expect(codRisk({ cancelled_count: 2, returns_count: 0 })).toBe(true);
    expect(codRisk({ cancelled_count: 0, returns_count: 2 })).toBe(true);
  });

  it("says audit actions in plain words", () => {
    expect(actionLabel("customers.update")).toBe("Details changed");
    expect(actionLabel("customers.cuaddr_01ABC")).toBe("Address changed");
    expect(actionLabel("customer.password_changed")).toBe("Password changed");
    expect(actionLabel("something.else")).toBe("something.else");
  });
});

describe("forgot the password, no email (issue 2000)", () => {
  const phoneOnly: Customer = {
    id: CUS,
    email: null,
    first_name: "Test",
    last_name: null,
    company_name: null,
    phone: "01700000000",
    has_account: true,
    created_at: "2026-12-01T00:00:00Z",
  };

  it("the pass-through lets the link through, POST only, for a customer id only", () => {
    expect(allowedRoute("POST", emailRecoveryPath(CUS))).not.toBeNull();
    expect(allowedRoute("GET", emailRecoveryPath(CUS))).toBeNull();
    expect(allowedRoute("POST", emailRecoveryPath("prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2B"))).toBeNull();
  });

  it("is the Owner's card, for an account without an email; it stays after sending", () => {
    expect(showsRecovery(phoneOnly, true, false)).toBe(true);
    expect(showsRecovery(phoneOnly, false, false)).toBe(false);
    expect(showsRecovery({ ...phoneOnly, has_account: false }, true, false)).toBe(false);
    const added = { ...phoneOnly, email: "new@example.com" };
    expect(showsRecovery(added, true, false)).toBe(false);
    expect(showsRecovery(added, true, true)).toBe(true);
    expect(showsRecovery(added, false, true)).toBe(false);
  });

  it("sends only after both checks and with an address, trimmed", () => {
    const ready = {
      email: " a@example.com ",
      called: true,
      proof: "recent_order",
      locale: "bn",
    } as const;
    expect(recoveryBody(ready)).toEqual({
      new_email: "a@example.com",
      called_number: true,
      proof: "recent_order",
      locale: "bn",
    });
    expect(recoveryBody({ ...ready, called: false })).toBeNull();
    expect(recoveryBody({ ...ready, proof: "" })).toBeNull();
    expect(recoveryBody({ ...ready, email: "a@example" })).toBeNull();
    expect(recoveryBody({ ...ready, email: "  " })).toBeNull();
  });

  it("says why a send was refused, never with the API's own words", () => {
    expect(recoveryError(new ApiError(409, null, "email_in_use"))).toBe("email_in_use");
    expect(recoveryError(new ApiError(409, null, "has_email"))).toBe("has_email");
    expect(recoveryError(new ApiError(409, null, "no_password"))).toBe("no_password");
    expect(recoveryError(new ApiError(409, null, "other"))).toBe("unavailable");
    expect(recoveryError(new ApiError(404))).toBe("not_found");
    expect(recoveryError(new ApiError(429))).toBe("too_many");
    expect(recoveryError(new ApiError(403))).toBe("forbidden");
    expect(recoveryError(new ApiError(400, "internal words"))).toBe("invalid");
    expect(recoveryError(new ApiError(503))).toBe("unavailable");
    expect(recoveryError(new Error("x"))).toBe("unavailable");
  });
});
