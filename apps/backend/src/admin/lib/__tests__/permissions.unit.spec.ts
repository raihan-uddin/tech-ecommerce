import {
  addGroupsRedirect,
  editPricesRedirect,
  hasAll,
  hasAny,
  menuCss,
  NEVER_OFFERED_MENU,
  settingsLanding,
  inviteRedirect,
  settingsRedirect,
  startRedirect,
} from "../permissions";

const accounts = { role: "accounts", permissions: ["cost.view", "audit.view", "orders.view"] };

describe("permission helpers", () => {
  it("hasAll needs every key", () => {
    expect(hasAll(accounts, "cost.view")).toBe(true);
    expect(hasAll(accounts, "cost.view", "cost.edit")).toBe(false);
  });
  it("hasAny needs one key", () => {
    expect(hasAny(accounts, "cost.edit", "audit.view")).toBe(true);
    expect(hasAny(accounts, "staff.manage")).toBe(false);
  });
  it("menuCss hides each refused link with its menu row, and nothing odd from the server", () => {
    expect(menuCss(undefined)).toBe("");
    expect(menuCss([])).toBe("");
    expect(menuCss(["/promotions", '/x"]{}body{display:none}'])).toBe(
      'a[href="/app/promotions"],:is(div, li):has(> div > a[href="/app/promotions"]){display:none!important}',
    );
  });
  it("Settings opens on a page the role can read: Store, else our first open page, else Profile", () => {
    const ours = ["/settings/business", "/settings/staff-roles", "/settings/activity-log"];
    expect(settingsLanding(undefined)).toBeNull();
    expect(settingsLanding(["/promotions"])).toBeNull(); // may read the Store page
    expect(settingsLanding(["/settings/store", "/settings/staff-roles"])).toBe(
      "/settings/business",
    );
    expect(settingsLanding(["/settings/store", ...ours])).toBe("/settings/profile");
  });
  it("a direct load of Edit prices goes to its product or variant, other pages stay put", () => {
    expect(editPricesRedirect("/products/prod_1/prices")).toBe("/products/prod_1");
    expect(editPricesRedirect("/products/prod_1/variants/variant_1/prices/")).toBe(
      "/products/prod_1/variants/variant_1",
    );
    expect(editPricesRedirect("/products/prod_1/edit")).toBeNull();
    expect(editPricesRedirect("/price-lists/plist_1/prices")).toBeNull();
  });
  it("a direct load of a customer's Add groups page goes to the customer, other pages stay put", () => {
    expect(addGroupsRedirect("/customers/cus_1/add-customer-groups")).toBe("/customers/cus_1");
    expect(addGroupsRedirect("/customers/cus_1/add-customer-groups/")).toBe("/customers/cus_1");
    expect(addGroupsRedirect("/customers/cus_1/edit")).toBeNull();
    expect(addGroupsRedirect("/customer-groups/cusgroup_1/add-customers")).toBeNull();
  });
  it("a direct load of Settings or its Store page follows the landing, other pages stay put (#854)", () => {
    const noStore = ["/settings/store", "/settings/staff-roles"];
    expect(settingsRedirect("/settings", noStore)).toBe("/settings/business");
    expect(settingsRedirect("/settings/store", noStore)).toBe("/settings/business");
    expect(settingsRedirect("/settings/store/", noStore)).toBe("/settings/business");
    expect(settingsRedirect("/settings/regions", noStore)).toBeNull();
    expect(settingsRedirect("/settings/storefront", noStore)).toBeNull();
    expect(settingsRedirect("/orders", noStore)).toBeNull();
    expect(settingsRedirect("/settings/store", ["/promotions"])).toBeNull(); // may read it
    expect(settingsRedirect("/settings/store", undefined)).toBeNull(); // not loaded yet
  });
  it("a role that may not see Orders starts on the first page it can open (issue 2137)", () => {
    expect(startRedirect("/orders", undefined)).toBeNull(); // not loaded yet
    expect(startRedirect("/orders", ["/promotions"])).toBeNull();
    expect(startRedirect("/orders", ["/orders"])).toBe("/products");
    expect(startRedirect("/orders/", ["/orders", "/products", "/inventory"])).toBe("/customers");
    expect(startRedirect("/orders/order_1", ["/orders"])).toBeNull(); // a deliberate choice
    const all = ["/products", "/inventory", "/customers", "/promotions", "/price-lists"];
    expect(startRedirect("/orders", ["/orders", ...all, "/demand", "/reviews"])).toBe(
      "/settings/profile",
    );
  });
  it("Medusa Cloud's Announcements link is hidden for every role", () => {
    expect(menuCss(NEVER_OFFERED_MENU)).toContain('a[href="/app/settings/announcements"]');
  });
  it("nothing is granted before permissions load", () => {
    expect(hasAll(undefined, "orders.view")).toBe(false);
    expect(hasAny(undefined, "orders.view")).toBe(false);
  });
  it("sends Medusa's own invite page to Roles & staff (#2137)", () => {
    expect(inviteRedirect("/settings/users/invite")).toBe("/settings/staff-roles");
    expect(inviteRedirect("/settings/users/invite/")).toBe("/settings/staff-roles");
    expect(inviteRedirect("/settings/users")).toBeNull();
    expect(inviteRedirect("/settings/users/user_01")).toBeNull();
    expect(inviteRedirect("/invite")).toBeNull(); // accepting an invite stays where it is
  });
});
