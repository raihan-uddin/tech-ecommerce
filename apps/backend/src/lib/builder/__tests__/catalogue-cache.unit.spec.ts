import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { ATTRIBUTE_MODULE } from "../../../modules/attribute";
import { builderSettings, engineInput, resetBuilderCache } from "../index";

// The catalogue kept for the storefront (20 s, one per process) and admin's "Test a build" with
// Builder rules not saved yet (issues 566, 1593).

/** A shop with no builder parts: every catalogue build reads the role attributes once. */
function fakeContainer() {
  const builds = jest.fn(async () => []);
  const services: Record<string, unknown> = {
    [ATTRIBUTE_MODULE]: { listAttributes: builds },
    [ContainerRegistrationKeys.QUERY]: { graph: async () => ({ data: [] }) },
  };
  const container = {
    resolve: (key: string) => services[key] ?? { getSetting: async () => null },
  } as unknown as MedusaContainer;
  return { builds, container };
}

describe("builder catalogue cache (#1593)", () => {
  beforeEach(() => resetBuilderCache());

  it("keeps the shop's catalogue between requests", async () => {
    const { builds, container } = fakeContainer();
    await engineInput(container);
    await engineInput(container);
    expect(builds).toHaveBeenCalledTimes(1);
  });

  it("a draft with other accessories does not replace the shop's catalogue", async () => {
    const { builds, container } = fakeContainer();
    const saved = await builderSettings(container);
    const draft = { ...saved, accessories: { ...saved.accessories, monitor: "variant_draft" } };

    await engineInput(container); // storefront: built and kept
    expect(builds).toHaveBeenCalledTimes(1);
    await engineInput(container, draft); // preview: built for this call only
    expect(builds).toHaveBeenCalledTimes(2);
    await engineInput(container); // storefront: still the kept one
    expect(builds).toHaveBeenCalledTimes(2);
    await engineInput(container, draft); // not kept for the next preview either
    expect(builds).toHaveBeenCalledTimes(3);
  });

  it("a draft with the saved accessories uses the shop's catalogue", async () => {
    const { builds, container } = fakeContainer();
    const saved = await builderSettings(container);
    await engineInput(container);
    await engineInput(container, { ...saved });
    expect(builds).toHaveBeenCalledTimes(1);
  });
});
