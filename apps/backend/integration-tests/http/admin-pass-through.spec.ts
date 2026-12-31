import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { Modules } from "@medusajs/framework/utils";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { staffUser } from "../helpers/staff";

jest.setTimeout(120 * 1000);

type Forwarded = { status: number; body: unknown };
type PassRequest = { method: string; path: string; search: string; contentType: string | null };

// The app's own code, not a copy (as staff-sign-out-behind-proxy.spec.ts).
const { forward } = jest.requireActual<{
  forward: (
    f: typeof fetch,
    origin: string,
    token: string,
    req: PassRequest,
    body: ArrayBuffer | null,
    ip: string | undefined,
  ) => Promise<Forwarded>;
}>("../../../admin/src/lib/admin-api");

// A 1×1 PNG.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

// Issue 2310: writes forwarded by apps/admin pass the backend's write guard (admin-write-guard.ts),
// and the API's RBAC still decides for the staff member's own token.
medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    beforeEach(async () => {
      resetRateLimits();
      await seedRoles(getContainer());
    });

    const tokenOf = (headers: { authorization: string }) =>
      headers.authorization.slice("Bearer ".length);

    it("a JSON write and an image upload pass the write guard; RBAC decides", async () => {
      const container = getContainer();
      const origin = new URL(api.defaults.baseURL!).origin;
      const owner = await staffUser(container, "owner");
      const [product] = await container
        .resolve(Modules.PRODUCT)
        .createProducts([{ title: "Before", status: "draft" }]);

      const json = new TextEncoder().encode(JSON.stringify({ title: "After" }));
      const write = await forward(
        fetch,
        origin,
        tokenOf(owner.headers),
        {
          method: "POST",
          path: `/admin/products/${product!.id}`,
          search: "?fields=id,title",
          contentType: "application/json",
        },
        json.buffer as ArrayBuffer,
        "198.51.100.30",
      );
      expect(write.status).toBe(200);
      expect((write.body as { product: { title: string } }).product.title).toBe("After");

      const form = new FormData();
      form.append("files", new Blob([new Uint8Array(PNG)], { type: "image/png" }), "a.png");
      const request = new Request("http://upload.invalid", { method: "POST", body: form });
      const upload = await forward(
        fetch,
        origin,
        tokenOf(owner.headers),
        {
          method: "POST",
          path: "/admin/uploads",
          search: "",
          contentType: request.headers.get("content-type"),
        },
        await request.arrayBuffer(),
        "198.51.100.30",
      );
      expect(upload.status).toBe(200);
      expect((upload.body as { files: unknown[] }).files).toHaveLength(1);

      // The pass-through widens nothing: a role without catalogue.edit is refused by the API.
      const support = await staffUser(container, "support_readonly");
      const refused = await forward(
        fetch,
        origin,
        tokenOf(support.headers),
        {
          method: "POST",
          path: `/admin/products/${product!.id}`,
          search: "",
          contentType: "application/json",
        },
        new TextEncoder().encode(JSON.stringify({ title: "Not mine" })).buffer as ArrayBuffer,
        "198.51.100.31",
      );
      expect(refused.status).toBe(403);
      const [after] = await container
        .resolve(Modules.PRODUCT)
        .listProducts({ id: product!.id }, { select: ["title"] });
      expect(after!.title).toBe("After");
    });
  },
});
