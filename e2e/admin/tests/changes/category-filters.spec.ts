import { expect, test } from "@playwright/test";
import { ok, staffApi, storeApi } from "../../api.ts";
import { staffState } from "../../staff.ts";

// Category filters widget (issue 310), as the Owner: a filter is moved down and one is switched
// off; the Store API facets follow, each change is in the audit log, and a role without
// `catalogue.edit` (the Writer) sees the list but cannot change or save it.
// The three attributes come from the e2e seed (seed-staff.cjs); the category is this run's own.

test.use({ storageState: staffState("owner") });

const KEYS = ["e2e_filter_a", "e2e_filter_b", "e2e_filter_c"];
const SHOWN = "Shown as a filter";

test("moves a filter down, switches one off; store facets and audit follow; a Writer cannot save", async ({
  page,
  browser,
}) => {
  const owner = await staffApi("owner");
  const { attributes } = await ok<{ attributes: { id: string; key: string }[] }>(
    await owner.get("/admin/attributes"),
  );
  const [a, b, c] = KEYS.map((key) => attributes.find((x) => x.key === key)!);
  expect(a && b && c, "the e2e seed's filter attributes").toBeTruthy();
  const { product_category: category } = await ok<{
    product_category: { id: string; handle: string };
  }>(
    await owner.post("/admin/product-categories", {
      data: { name: `E2E Filters ${Date.now()}`, is_active: true, is_internal: false },
    }),
  );
  try {
    const attributesPath = `/admin/categories/${category.id}/attributes`;
    for (const attribute of [a, b, c]) {
      await ok(await owner.post(attributesPath, { data: { add: attribute!.id } }));
    }
    const store = await storeApi(owner);
    const storeFacets = async () => {
      const { facets } = await ok<{ facets: { key: string }[] }>(
        await store.get(`/store/categories/${category.handle}/facets`),
      );
      return facets.map((f) => f.key);
    };
    expect(await storeFacets()).toEqual(KEYS);

    await page.goto(`/app/categories/${category.id}`, { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "Filters", exact: true })).toBeVisible();

    // Each change is saved as it is made.
    await page.getByRole("button", { name: "E2E filter A, Move down" }).click();
    await expect(page.getByText("Filters saved").first()).toBeVisible();
    await expect.poll(storeFacets).toEqual(["e2e_filter_b", "e2e_filter_a", "e2e_filter_c"]);

    const switchC = page.getByRole("switch", { name: `E2E filter C, ${SHOWN}` });
    await expect(switchC).toBeEnabled();
    await switchC.click();
    await expect(switchC).not.toBeChecked();
    await expect.poll(storeFacets).toEqual(["e2e_filter_b", "e2e_filter_a"]);

    // The audit log has the new order and the switched-off filter, by the Owner.
    const { entries } = await ok<{
      entries: { actor_role: string; before: unknown; after: Record<string, unknown> }[];
    }>(
      await owner.get(
        `/admin/audit?action=category.attributes.update&entity_id=${category.id}&limit=50`,
      ),
    );
    const changes = entries.filter((e) => e.actor_role === "owner").map((e) => e.after);
    expect(changes).toContainEqual(
      expect.objectContaining({ attribute: "e2e_filter_c", is_facet: false }),
    );
    expect(changes).toContainEqual({ order: ["e2e_filter_b", "e2e_filter_a", "e2e_filter_c"] });

    // A Writer has no `catalogue.edit`: the server refuses, and the widget offers nothing to press.
    const writer = await staffApi("writer");
    const refused = await writer.post(attributesPath, {
      data: { attribute_id: c!.id, is_facet: true },
    });
    expect(refused.status()).toBe(403);
    expect(
      (await writer.post(attributesPath, { data: { order: [a!.id, b!.id, c!.id] } })).status(),
    ).toBe(403);
    const writerContext = await browser.newContext({
      storageState: staffState("writer"),
      extraHTTPHeaders: { "x-forwarded-proto": "https" },
    });
    const writerPage = await writerContext.newPage();
    await writerPage.goto(`/app/categories/${category.id}`, { waitUntil: "domcontentloaded" });
    await expect(writerPage.getByRole("heading", { name: "Filters", exact: true })).toBeVisible();
    await expect(writerPage.getByText("E2E filter B")).toBeVisible();
    await expect(writerPage.getByRole("switch", { name: new RegExp(SHOWN) })).toHaveCount(0);
    await expect(writerPage.getByRole("button", { name: /Move (up|down)/ })).toHaveCount(0);
    await writerContext.close();
    expect(await storeFacets()).toEqual(["e2e_filter_b", "e2e_filter_a"]);
  } finally {
    await ok(await owner.delete(`/admin/product-categories/${category.id}`));
  }
});
