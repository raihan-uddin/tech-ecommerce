import { requireStepHandler } from "../slug-redirects";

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
