import type { MedusaContainer } from "@medusajs/framework/types";
import type { StaffAccess } from "../../../modules/staff-rbac/service";
import { locationScopeProblem } from "../location-scope";

// Location scope of staff (issue 752): who may give which role at which location.

const fake = (known: string[]) =>
  ({
    resolve: () => ({
      listStockLocations: async ({ id }: { id: string[] }) =>
        id.filter((i) => known.includes(i)).map((i) => ({ id: i })),
    }),
  }) as unknown as MedusaContainer;

const owner: StaffAccess = { role: "owner", permissions: ["staff.manage"], disabled: false };
const manager = (location_id: string | null = null): StaffAccess => ({
  role: "manager",
  permissions: ["staff.invite_limited"],
  disabled: false,
  location_id,
});

describe("locationScopeProblem", () => {
  const container = fake(["sloc_a", "sloc_b"]);

  it("Sales / Showroom and Warehouse / Stock need a location; other roles have none", async () => {
    for (const role of ["sales_showroom", "warehouse_stock"]) {
      expect(await locationScopeProblem(container, owner, role, undefined)).toMatchObject({
        status: 400,
      });
      expect(await locationScopeProblem(container, owner, role, "sloc_a")).toBeNull();
    }
    for (const role of ["writer", "manager", "accounts"]) {
      expect(await locationScopeProblem(container, owner, role, "sloc_a")).toMatchObject({
        status: 400,
      });
      expect(await locationScopeProblem(container, owner, role, null)).toBeNull();
    }
  });

  it("the location must be one of this shop's", async () => {
    expect(await locationScopeProblem(container, owner, "sales_showroom", "sloc_x")).toEqual({
      status: 400,
      message: "Unknown location.",
    });
  });

  it("not required for a role change by the Owner, but still checked when given", async () => {
    expect(
      await locationScopeProblem(container, owner, "sales_showroom", undefined, false),
    ).toBeNull();
    expect(
      await locationScopeProblem(container, owner, "sales_showroom", "sloc_x", false),
    ).toMatchObject({
      status: 400,
    });
  });

  it("someone limited to a location cannot give another one; an unlimited manager can", async () => {
    expect(
      await locationScopeProblem(container, manager("sloc_a"), "sales_showroom", "sloc_b"),
    ).toEqual({
      status: 403,
      message: "You can only give access to your own location.",
    });
    expect(
      await locationScopeProblem(container, manager("sloc_a"), "sales_showroom", "sloc_a"),
    ).toBeNull();
    expect(
      await locationScopeProblem(container, manager(null), "sales_showroom", "sloc_b"),
    ).toBeNull();
    // The Owner is never limited, even with a location of their own.
    expect(
      await locationScopeProblem(
        container,
        { ...owner, location_id: "sloc_a" },
        "sales_showroom",
        "sloc_b",
      ),
    ).toBeNull();
  });
});
