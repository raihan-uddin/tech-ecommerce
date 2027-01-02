import { outdatedContentMarks, requireStepHandler } from "../slug-redirects";

// Boot fails when Medusa's private step map no longer has the handler this hook wraps (issue 1042).
// Importing the module also attaches the real handlers; a missing handler must throw instead.

describe("requireStepHandler (issue 1042)", () => {
  it("throws when the workflow has no handlers_ map", () => {
    expect(() => requireStepHandler("update-products", "update-products", {})).toThrow(
      /slug-redirects\.ts/,
    );
  });

  it("throws when the step handler is missing", () => {
    expect(() =>
      requireStepHandler("update-products", "update-products", { handlers_: new Map() }),
    ).toThrow(/apps\/backend\/src\/workflows\/hooks\/slug-redirects\.ts/);
  });

  it("throws when invoke is not a function", () => {
    const handlers_ = new Map([["update-products", { invoke: "not-a-function" }]]);
    expect(() => requireStepHandler("update-products", "update-products", { handlers_ })).toThrow(
      /missing an invoke handler/,
    );
  });
});

describe("requireStepHandler names the hook that cannot attach (issue 2473)", () => {
  it("the slug redirects by default, another hook by its own name", () => {
    expect(() => requireStepHandler("update-products", "update-products", {})).toThrow(
      /Automatic slug redirects cannot attach/,
    );
    expect(() =>
      requireStepHandler("update-products", "update-products", {}, "Counting switched on again"),
    ).toThrow(/so Counting switched on again cannot attach/);
  });
});

describe("outdatedContentMarks (issue 1739)", () => {
  const prev = [
    { id: "p1", description: "Old." },
    { id: "p2", description: "Old." },
    { id: "p3", description: "Old." },
  ];
  const next = [
    { id: "p1", metadata: { content_status: "unique" } },
    { id: "p2", metadata: { content_status: "distributor_copy" } },
    { id: "p3", metadata: { note: "never marked" } },
  ];

  it("lists the products whose text changed, with the mark they had", () => {
    const products = ["p1", "p2", "p3"].map((id) => ({ id, description: "New." }));
    const marks = [
      { id: "p1", mark: "unique" },
      { id: "p2", mark: "distributor_copy" },
    ];
    expect(outdatedContentMarks({ products }, prev, next)).toEqual(marks);
    // One update for a selector, on top of the payload or under `data`.
    const update = { description: "New." };
    expect(outdatedContentMarks({ selector: {}, update }, prev, next)).toEqual(marks);
    expect(outdatedContentMarks({ data: { selector: {}, update } }, prev, next)).toEqual(marks);
  });

  it("leaves a mark the write sets, the same description and a write without one", () => {
    const products = [
      { id: "p1", description: "New.", metadata: { content_status: "unique" } },
      { id: "p2", description: "Old." },
      { id: "p3", title: "Renamed" },
    ];
    const before = (metadata: Record<string, unknown> | null) => [
      { id: "p1", description: "Old.", metadata },
      ...prev.slice(1),
    ];
    // Another mark or none was stored.
    for (const stored of [{ content_status: "distributor_copy" }, { content_status: "" }, null]) {
      expect(outdatedContentMarks({ products }, before(stored), next)).toEqual([]);
    }
    // The stored mark sent back with new words: cleared.
    expect(outdatedContentMarks({ products }, before({ content_status: "unique" }), next)).toEqual([
      { id: "p1", mark: "unique" },
    ]);
    const update = { title: "Renamed", metadata: { note: "x" } };
    expect(outdatedContentMarks({ selector: {}, update }, [{ id: "p1" }], next)).toEqual([]);
  });
});
