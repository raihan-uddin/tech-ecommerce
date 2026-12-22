import {
  canRearm,
  productHref,
  requestStatusFilter,
  showContacts,
  stageOf,
  statusFor,
} from "../demand";

describe("request stages (lead decision 3 Dec)", () => {
  it("maps stored statuses to New / Called back / Done", () => {
    expect(stageOf("open")).toBe("new");
    expect(stageOf("called")).toBe("called");
    expect(stageOf("fulfilled")).toBe("done");
    expect(stageOf("closed")).toBe("done");
  });
  it("moving to a stage saves one status", () => {
    expect(statusFor("new")).toBe("open");
    expect(statusFor("called")).toBe("called");
    expect(statusFor("done")).toBe("fulfilled");
  });
  it("filters send the statuses the API accepts; Done covers fulfilled and closed", () => {
    expect(requestStatusFilter("done")).toBe("fulfilled,closed");
    expect(requestStatusFilter("called")).toBe("called");
    expect(requestStatusFilter("new")).toBe("open");
    expect(requestStatusFilter("all")).toBeUndefined();
  });
});

describe("contacts and links", () => {
  it("contacts need customers.view (Warehouse and Content & SEO see demand without them)", () => {
    expect(showContacts(["demand.view", "customers.view"])).toBe(true);
    expect(showContacts(["demand.view"])).toBe(false);
    expect(showContacts(undefined)).toBe(false);
  });
  it("links to the product, none for free-text requests", () => {
    expect(productHref("prod_1")).toBe("/products/prod_1");
    expect(productHref(null)).toBeNull();
  });
});

describe("re-arming a stock alert (issue 857)", () => {
  it("only a notified or failed alert", () => {
    expect(canRearm("notified")).toBe(true);
    expect(canRearm("failed")).toBe(true);
    for (const s of ["active", "sending", "cancelled"] as const) expect(canRearm(s)).toBe(false);
  });
});
