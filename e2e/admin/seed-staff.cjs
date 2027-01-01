// Seeds one staff user per role for the admin suite (issue 853). Run it from apps/backend after
// the store seed, against a throwaway database only (its name must end in _e2e):
//   E2E_ADMIN_PASSWORD=<generated> pnpm exec medusa exec ../../e2e/admin/seed-staff.cjs
// Each user is <role key>@staff.e2e.invalid. Location-scoped roles get the first stock location.
// Safe to re-run: users that exist are left alone (their role is set again).
// Also three spec attributes (`e2e_filter_a|b|c`) for the category filters spec: the store seed
// has none, and attribute definitions otherwise come only from a catalogue import.
// Also ten waiting reviews for the Reviews screen, a customer deleted from the list with an order,
// and an online payment without an order.
// Plain CommonJS with no imports: `medusa exec` requires this from outside the backend package,
// so modules are resolved from the container by their registration keys.

// Same list as LOCATION_SCOPED_ROLES in apps/backend/src/lib/rbac/matrix.ts; keep them together.
const LOCATION_SCOPED = new Set(["sales_showroom", "warehouse_stock"]);
const STAFF_DOMAIN = "@staff.e2e.invalid";
const staffEmail = (role) => `${role}${STAFF_DOMAIN}`;

const FILTER_ATTRIBUTES = ["a", "b", "c"].map((n) => ({
  key: `e2e_filter_${n}`,
  label: { en: `E2E filter ${n.toUpperCase()}`, bn: `E2E ফিল্টার ${n.toUpperCase()}` },
  type: "text",
  is_filter: true,
}));

/** @param {{ container: { resolve(key: string): any } }} args */
async function seedStaff({ container }) {
  // Never on a real installation: these users share one known password.
  if (process.env.NODE_ENV === "production") throw new Error("Refused: NODE_ENV is production");
  let database = "";
  try {
    database = decodeURIComponent(new URL(process.env.DATABASE_URL ?? "").pathname.slice(1));
  } catch {
    // reported below
  }
  if (!database.endsWith("_e2e")) {
    throw new Error(`Refused: the database name must end in _e2e (got "${database}")`);
  }
  const password = process.env.E2E_ADMIN_PASSWORD;
  if (!password || password.length < 12) {
    throw new Error("E2E_ADMIN_PASSWORD (12+ characters) is required");
  }
  const users = container.resolve("user");
  const auth = container.resolve("auth");
  const rbac = container.resolve("staff_rbac");
  const locations = container.resolve("stock_location");

  const others = (await users.listUsers({})).filter((u) => !u.email.endsWith(STAFF_DOMAIN));
  if (others.length) throw new Error(`Refused: the database has real users (${others.length})`);

  const roles = await rbac.listRoles({});
  if (!roles.length) throw new Error("No staff roles: run the store seed first");
  const [location] = await locations.listStockLocations({}, { take: 1 });

  for (const { key } of roles) {
    const email = staffEmail(key);
    let [user] = await users.listUsers({ email });
    if (!user) {
      [user] = await users.createUsers([{ email, first_name: key }]);
      const { authIdentity, error } = await auth.register("emailpass", {
        body: { email, password },
      });
      if (error) throw new Error(`${email}: ${error}`);
      await auth.updateAuthIdentities({ id: authIdentity.id, app_metadata: { user_id: user.id } });
    }
    const scoped = LOCATION_SCOPED.has(key) ? (location?.id ?? null) : null;
    await rbac.setUserRole(user.id, key, scoped);
    console.log(`staff: ${email} → ${key}${scoped ? ` @ ${scoped}` : ""}`);
  }

  const attributes = container.resolve("attribute");
  const have = await attributes.listAttributes({ key: FILTER_ATTRIBUTES.map((a) => a.key) });
  const missing = FILTER_ATTRIBUTES.filter((a) => !have.some((h) => h.key === a.key));
  if (missing.length) await attributes.createAttributes(missing);
  console.log(`attributes: ${FILTER_ATTRIBUTES.map((a) => a.key).join(", ")}`);
  await seedReviews(container);
  await seedPaidWithoutOrder(container);
  await seedDeletedCustomer(container);
  await seedOrderWithoutCustomer(container);
  await seedJoinedOrders(container);
}

// 500 taka taken online an hour ago, without an order (tests/changes/unsettled-payments.spec.ts,
// issue 518). Written as rows: no gateway is on in this shop, and none may be asked.
async function seedPaidWithoutOrder(container) {
  const sql = container.resolve("__pg_connection__");
  const { rowCount } = await sql.raw("select 1 from payment where id = 'pay_e2e_518'");
  if (rowCount) return;
  const collection = await container
    .resolve("payment")
    .createPaymentCollections({ currency_code: "bdt", amount: 500 });
  const sslcommerz = "pp_sslcommerz_default";
  const money = '{"value": "500", "precision": 20}';
  const data = '{"ref": "e2e518", "amount": "500.00"}';
  await sql.raw(
    `insert into payment_session
            (id, currency_code, amount, raw_amount, provider_id, data, status, payment_collection_id)
     values ('payses_e2e518', 'bdt', 500, ?::jsonb, ?, ?::jsonb, 'authorized', ?)`,
    [money, sslcommerz, data, collection.id],
  );
  await sql.raw(
    `insert into payment (id, currency_code, amount, raw_amount, provider_id, data,
            payment_collection_id, payment_session_id, captured_at)
     values ('pay_e2e_518', 'bdt', 500, ?::jsonb, ?, ?::jsonb, ?, 'payses_e2e518',
            now() - interval '1 hour')`,
    [money, sslcommerz, data, collection.id],
  );
  await sql.raw(
    `insert into capture (id, amount, raw_amount, payment_id)
     values ('capt_e2e_518', 500, ?::jsonb, 'pay_e2e_518')`,
    [money],
  );
  console.log("payments: 1 paid online, without an order");
}

// A customer who was deleted from the list, with a cancelled order (tests/changes/
// account-deletion.spec.ts, issue 2010). The server refuses that delete now, so it is made here.
const DELETED_EMAIL = "deleted-customer@e2e.invalid";

async function seedDeletedCustomer(container) {
  const orders = container.resolve("order");
  const existing = await orders.listOrders({ email: DELETED_EMAIL });
  if (existing.length) return;
  const customers = container.resolve("customer");
  const customer = await customers.createCustomers({ email: DELETED_EMAIL, first_name: "Deleted" });
  const [region] = await container.resolve("region").listRegions({}, { take: 1 });
  const [channel] = await container.resolve("sales_channel").listSalesChannels({}, { take: 1 });
  const address = { first_name: "Deleted", address_1: "Road 1", city: "Dhaka", country_code: "bd" };
  await orders.createOrders({
    status: "canceled",
    customer_id: customer.id,
    email: DELETED_EMAIL,
    currency_code: "bdt",
    region_id: region?.id,
    sales_channel_id: channel?.id,
    shipping_address: address,
    billing_address: address,
    items: [{ title: "E2E deleted customer", quantity: 1, unit_price: 100 }],
  });
  await customers.softDeleteCustomers([customer.id]);
  console.log("customer: 1 deleted, with an order");
}

// Two cancelled orders with one mobile and no customer record (the same spec, issue 2059). The
// test erases the first, so a new pair is made each time.
async function seedOrderWithoutCustomer(container) {
  const [region] = await container.resolve("region").listRegions({}, { take: 1 });
  const [channel] = await container.resolve("sales_channel").listSalesChannels({}, { take: 1 });
  const phone = `018${String(Date.now()).slice(-8)}`;
  const order = (first_name, city) => {
    const address = { first_name, phone, address_1: "Road 2", city, country_code: "bd" };
    return {
      status: "canceled",
      currency_code: "bdt",
      region_id: region?.id,
      sales_channel_id: channel?.id,
      shipping_address: address,
      billing_address: address,
      items: [{ title: "E2E no customer record", quantity: 1, unit_price: 100 }],
    };
  };
  await container
    .resolve("order")
    .createOrders([order("NoRecordOne", "Dhaka"), order("NoRecordTwo", "Sylhet")]);
  console.log("orders: 2 without a customer record");
}

// Two orders that joined an account, one a language (tests/changes/order-joined-account.spec.ts,
// issue 2112). A real join needs a link from an email, so it is written as lib/order-join.ts does:
// the order in the account, and the entry in the activity log with the guest it came from. The
// test moves them back, so a new pair is made each time.
async function seedJoinedOrders(container) {
  const customers = container.resolve("customer");
  const email = `joined-${Date.now()}@e2e.invalid`;
  const [account, guest] = await customers.createCustomers([
    { email, first_name: "Joined", has_account: true },
    { email, first_name: "Guest", has_account: false },
  ]);
  const [region] = await container.resolve("region").listRegions({}, { take: 1 });
  const [channel] = await container.resolve("sales_channel").listSalesChannels({}, { take: 1 });
  const address = { first_name: "Joined", address_1: "Road 3", city: "Dhaka", country_code: "bd" };
  const orders = await container.resolve("order").createOrders(
    ["en", "bn"].map((lang) => ({
      customer_id: account.id,
      email,
      currency_code: "bdt",
      region_id: region?.id,
      sales_channel_id: channel?.id,
      shipping_address: address,
      billing_address: address,
      items: [{ title: `E2E joined ${lang}`, quantity: 1, unit_price: 100 }],
    })),
  );
  const sql = container.resolve("__pg_connection__");
  for (const order of orders) {
    await sql.raw(
      `insert into audit_entry (id, actor_role, action, entity_type, entity_id, before, after)
       values ('audit_' || md5('order.joined_account:' || ?::text), 'customer',
               'order.joined_account', 'order', ?, ?::jsonb, ?::jsonb)`,
      [
        order.id,
        order.id,
        JSON.stringify({ customer_id: guest.id }),
        JSON.stringify({ customer_id: account.id }),
      ],
    );
  }
  console.log("orders: 2 that joined an account");
}

// Ten waiting reviews for the Reviews screen (tests/changes/reviews.spec.ts, issue 326). The
// customers are made-up ids: the admin list shows the public name only.
const REVIEW_CUSTOMERS = Array.from({ length: 10 }, (_, i) => `cus_e2e_review_${i}`);

async function seedReviews(container) {
  const reviews = container.resolve("reviews");
  const existing = await reviews.listProductReviews({ customer_id: REVIEW_CUSTOMERS });
  if (existing.length) return;
  const [product] = await container.resolve("product").listProducts({}, { take: 1 });
  await reviews.createProductReviews(
    REVIEW_CUSTOMERS.map((customer_id, i) => ({
      product_id: product?.id ?? "prod_e2e_reviews",
      customer_id,
      author_name: `Buyer ${i}`,
      rating: 5,
      text: `E2E review ${i}: works as described.`,
    })),
  );
  console.log(`reviews: ${REVIEW_CUSTOMERS.length} waiting`);
}

module.exports = { default: seedStaff };
