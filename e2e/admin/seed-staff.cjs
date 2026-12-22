// Seeds one staff user per role for the admin suite (issue 853). Run it from apps/backend after
// the store seed, against a throwaway database only:
//   E2E_ADMIN_PASSWORD=<generated> pnpm exec medusa exec ../../e2e/admin/seed-staff.cjs
// Each user is <role key>@staff.e2e.invalid. Location-scoped roles get the first stock location.
// Safe to re-run: users that exist are left alone (their role is set again).
// Plain CommonJS with no imports: `medusa exec` requires this from outside the backend package,
// so modules are resolved from the container by their registration keys.

const LOCATION_SCOPED = new Set(["sales_showroom", "warehouse_stock"]);
const staffEmail = (role) => `${role}@staff.e2e.invalid`;

/** @param {{ container: { resolve(key: string): any } }} args */
async function seedStaff({ container }) {
  const password = process.env.E2E_ADMIN_PASSWORD;
  if (!password || password.length < 12) {
    throw new Error("E2E_ADMIN_PASSWORD (12+ characters) is required");
  }
  const users = container.resolve("user");
  const auth = container.resolve("auth");
  const rbac = container.resolve("staff_rbac");
  const locations = container.resolve("stock_location");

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
}

module.exports = { default: seedStaff };
