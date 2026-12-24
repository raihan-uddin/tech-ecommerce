import { publicOrderMetadata } from "../../order-privacy";
import { installationRows, orderInstallations } from "../order-installation";

// What a package's installation costs, on the order (issue 2106): read by the order emails, the
// invoice, the customer's order pages and staff. Paid when installed, so in no total.
const ID = "pkg_0123456789abcdef";
const label = { en: "CCTV package · Home · 4 cameras", bn: "সিসিটিভি প্যাকেজ · বাসা · 4টি ক্যামেরা" };
const line = (install: string, amount?: unknown, id = ID) => ({
  metadata: {
    package: {
      id,
      role: "camera",
      label,
      edit: "eyJhIjoxfQ",
      install,
      ...(amount !== undefined && { install_amount: amount }),
    },
  },
});

describe("installation of an order's packages (issue 2106)", () => {
  it("once per package, with the amount it was ordered with", () => {
    const items = [line("band", 2600), line("band", 2600), { metadata: null }, {}];
    expect(orderInstallations(items)).toEqual([
      { package_id: ID, label, mode: "band", amount: 2600 },
    ]);
    expect(installationRows(orderInstallations(items), "en")).toEqual([
      [`Installation (${label.en})`, "৳2,600. Pay at installation. Not part of this order."],
    ]);
    expect(installationRows(orderInstallations(items), "bn")).toEqual([
      [
        `ইনস্টলেশন (${label.bn})`,
        "৳2,600। ইনস্টলেশনের সময় পেমেন্ট করবেন। এই অর্ডারের মধ্যে এটি ধরা নেই।",
      ],
    ]);
  });

  it("without an amount: said by how it is priced, or not at all", () => {
    const text = (install: string) =>
      installationRows(orderInstallations([line(install, null)]), "en").map((r) => r[1]);
    expect(text("phone")).toEqual(["We will confirm the price over the phone"]);
    expect(text("band")).toEqual(["We will confirm the price over the phone"]);
    expect(text("per_door")).toEqual(["We will confirm the price over the phone"]);
    expect(text("survey")).toEqual(["We will quote the price after a site survey"]);
    expect(text("self")).toEqual(["Delivery only: you install"]);
    expect(text("off")).toEqual([]);
  });

  it("an order from before the amount was kept says nothing", () => {
    expect(orderInstallations([line("band")])).toEqual([]);
    expect(orderInstallations(null)).toEqual([]);
  });

  it("the customer's copy has the id, name, pricing and amount, each checked; nothing else", () => {
    const sent = (pkg: unknown) =>
      (
        publicOrderMetadata({ order: { items: [{ metadata: { package: pkg, private: 1 } }] } }) as {
          order: { items: { metadata: Record<string, unknown> }[] };
        }
      ).order.items[0]!.metadata;
    expect(sent(line("band", 2600).metadata.package)).toEqual({
      package: { id: ID, label, install: "band", install_amount: 2600 },
    });
    // Not known stays not known.
    expect(sent(line("band").metadata.package)).toEqual({
      package: { id: ID, label, install: "band" },
    });
    for (const odd of [-1, 0, 12.5, "2600", { amount: 1 }]) {
      expect(sent(line("band", odd).metadata.package)).toMatchObject({
        package: { install_amount: null },
      });
    }
    expect(
      sent({ id: ID, label: "x", install: 5, install_amount: 100, edit: "e", extra: [1] }),
    ).toEqual({ package: { id: ID, label: { en: "", bn: "" }, install: "", install_amount: 100 } });
    expect(sent("text")).toEqual({ package: null });
  });
});
