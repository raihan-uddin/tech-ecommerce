import { checkProductText, descriptionOutdatesStatus } from "../product-text-guard";

// Issue 303: one validator for every writer of the product text keys.
describe("product text guard", () => {
  it("checks only the product text keys, and cleans them in place", () => {
    const write = {
      metadata: { title_bn: "  নাম \n এক ", warranty_text: " 1 year ", note: "<b>kept</b>" },
    };
    expect(checkProductText(write)).toBeNull();
    expect(write.metadata).toEqual({
      title_bn: "নাম এক",
      warranty_text: "1 year",
      note: "<b>kept</b>",
    });
    // "" clears a key, as on the content route.
    expect(checkProductText({ metadata: { content_status: "" } })).toBeNull();
  });

  it("returns the content route's error for a value it would refuse", () => {
    expect(checkProductText({ metadata: { description_bn: "<script>x</script>" } })).toContain(
      "plain text",
    );
    expect(checkProductText({ metadata: { warranty_text_bn: "x".repeat(601) } })).toContain(
      "warranty_text_bn",
    );
    expect(checkProductText({ metadata: { content_status: "missing" } })).toContain(
      "content_status",
    );
    expect(checkProductText({ metadata: { title_bn: 5 } })).toContain("title_bn");
  });

  it("leaves writes without those keys alone", () => {
    for (const write of [undefined, null, {}, { metadata: null }, { metadata: { note: "x" } }]) {
      expect(checkProductText(write)).toBeNull();
    }
  });

  it("a changed description outdates the content mark unless the write sets one", () => {
    const stored = { description: "Old words.", metadata: { content_status: "unique" } };
    expect(descriptionOutdatesStatus(stored, { description: "New words." })).toBe(true);
    expect(descriptionOutdatesStatus(stored, { description: null })).toBe(true);
    // Unchanged, not sent, or marked by the same write.
    expect(descriptionOutdatesStatus(stored, { description: "Old words." })).toBe(false);
    expect(descriptionOutdatesStatus(stored, { metadata: { note: "x" } })).toBe(false);
    expect(
      descriptionOutdatesStatus(stored, {
        description: "New words.",
        metadata: { content_status: "distributor_copy" },
      }),
    ).toBe(false);
    // The stored mark sent back, as an exported file does, says nothing about the new words.
    const sentBack = { metadata: { content_status: "unique" } };
    expect(descriptionOutdatesStatus(stored, { description: "New words.", ...sentBack })).toBe(
      true,
    );
    expect(descriptionOutdatesStatus(stored, { description: "Old words.", ...sentBack })).toBe(
      false,
    );
    // Nothing to clear.
    expect(
      descriptionOutdatesStatus({ description: "Old", metadata: {} }, { description: "N" }),
    ).toBe(false);
    expect(descriptionOutdatesStatus(undefined, { description: "N" })).toBe(false);
  });
});
