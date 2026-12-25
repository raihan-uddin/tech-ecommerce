import loadApi from "@medusajs/medusa/loaders/api";

/**
 * How Medusa reads the lists in a query string. The limit comes from Medusa 2.25.4; until we are on
 * that version it is in patches/@medusajs__medusa@2.23.1.patch.
 */
type Handler = (req: { url: string; query?: unknown }, res: unknown, next: () => void) => void;

async function query(url: string): Promise<Record<string, unknown>> {
  let read: Handler | undefined;
  // The first thing Medusa's loader adds is the reader itself; the routes are not needed here.
  const app = {
    use: (handler: Handler) => {
      read = handler;
      throw new Error("enough");
    },
  };
  await expect(loadApi({ app, container: {}, plugins: [] } as never)).rejects.toThrow("enough");
  const req: { url: string; query?: unknown } = { url };
  read?.(req, {}, () => undefined);
  return req.query as Record<string, unknown>;
}

describe("lists in a query string", () => {
  it("reads the ways our shop, the admin and the SDK send a list", async () => {
    expect((await query("/store/products?id[]=a&id[]=b")).id).toEqual(["a", "b"]);
    expect((await query("/store/products?id[0]=a&id[1]=b")).id).toEqual(["a", "b"]);
    expect((await query("/store/products?id=a&id=b")).id).toEqual(["a", "b"]);
    expect((await query("/admin/orders?created_at[$gte]=2026")).created_at).toEqual({
      $gte: "2026",
    });
  });

  it("keeps a long list a list", async () => {
    const ids = Array.from({ length: 900 }, (_, i) => `prod_${i}`);
    const numbered = ids.map((id, i) => `id[${i}]=${id}`).join("&");
    expect((await query(`/store/products?${numbered}`)).id).toEqual(ids);
  });

  it("does not make a list of a number above the limit", async () => {
    expect((await query("/store/products?id[1001]=a")).id).toEqual({ "1001": "a" });
  });
});
