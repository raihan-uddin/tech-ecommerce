import { CSVNormalizer } from "@medusajs/framework/utils";
import "../product-import-metadata";

// Issue 1316: what Medusa's CSV import hands to the batch workflow.
describe("CSV import metadata guard", () => {
  const normalise = (rows: Record<string, string>[]) =>
    new CSVNormalizer(
      rows.map((row, i) => CSVNormalizer.preProcess(row, i + 1)),
      { regions: [] },
    ).proccess();

  it("strips the successor keys and the low-stock level from new and existing products", () => {
    const metadata = JSON.stringify({
      manufacturer_discontinued: true,
      successor_id: "prod_target",
      redirect_to_successor: true,
      in_stock_min: 3,
      note: "kept",
    });
    const { toCreate, toUpdate } = normalise([
      { "Product Handle": "new", "Product Title": "New", "Product Metadata": metadata },
      { "Product Id": "prod_1", "Product Handle": "old", "Product Metadata": metadata },
    ]);

    const kept = { manufacturer_discontinued: true, note: "kept" };
    expect(toCreate.new!.metadata).toEqual(kept);
    expect(toUpdate.prod_1!.metadata).toEqual(kept);
  });

  it("leaves the stored metadata alone when only guarded keys were sent", () => {
    const { toUpdate } = normalise([
      {
        "Product Id": "prod_1",
        "Product Title": "Renamed",
        "Product Metadata": JSON.stringify({ successor_id: "prod_target" }),
      },
    ]);

    expect(toUpdate.prod_1).toMatchObject({ id: "prod_1", title: "Renamed" });
    expect(toUpdate.prod_1).not.toHaveProperty("metadata");
  });

  it("keeps the content route's rules for the product text keys (issue 303)", () => {
    const row = (metadata: unknown) => [
      { "Product Id": "prod_1", "Product Metadata": JSON.stringify(metadata) },
    ];
    expect(() => normalise(row({ description_bn: "<script>alert(1)</script>" }))).toThrow(
      "plain text",
    );
    expect(() => normalise(row({ content_status: "missing" }))).toThrow("content_status");
    const { toUpdate } = normalise(row({ title_bn: " নাম \n এক ", content_status: "unique" }));
    expect(toUpdate.prod_1!.metadata).toEqual({ title_bn: "নাম এক", content_status: "unique" });
  });

  it("passes rows without a metadata column through", () => {
    const { toCreate } = normalise([{ "Product Handle": "plain", "Product Title": "Plain" }]);
    expect(toCreate.plain).toMatchObject({ handle: "plain", title: "Plain" });
  });
});
