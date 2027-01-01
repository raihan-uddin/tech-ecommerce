import { orderInstallations } from "../order-installation";
import { publicOrderMetadata } from "../order-privacy";

// What an order says about the installation of its builder packages (issue 2106).
const ID = "pkg_0123456789abcdef";
const OTHER = "pkg_fedcba9876543210";
const label = { en: "CCTV package · Home · 4 cameras", bn: "সিসিটিভি প্যাকেজ · বাসা · 4টি ক্যামেরা" };
const line = (install: unknown, amount?: unknown, id: unknown = ID) => ({
  metadata: {
    package: { id, role: "camera", label, edit: "eyJhIjoxfQ", install, install_amount: amount },
  },
});

describe("orderInstallations (issue 2106)", () => {
  it("once per package, with the amount it is paid there with", () => {
    expect(
      orderInstallations([
        line("band", 2600),
        line("band", 2600),
        line("per_door", 900, OTHER),
        { metadata: null },
        {},
      ]),
    ).toEqual([
      { label, price: "paid_there", amount: 2600 },
      { label, price: "paid_there", amount: 900 },
    ]);
  });

  it("priced by phone or after a survey: never an amount, whatever the metadata holds", () => {
    expect(orderInstallations([line("phone", 2600)])).toEqual([
      { label, price: "phone", amount: null },
    ]);
    expect(orderInstallations([line("survey", 2600)])).toEqual([
      { label, price: "survey", amount: null },
    ]);
  });

  it("nothing when the shop does not install, or for anything that is not a package", () => {
    for (const install of ["self", "off", "", undefined, 5]) {
      expect(orderInstallations([line(install, 2600)])).toEqual([]);
    }
    expect(orderInstallations([line("phone", null, "x")])).toEqual([]);
    expect(orderInstallations(undefined)).toEqual([]);
  });

  it("an amount that is no whole taka above 0 is not known", () => {
    for (const odd of [undefined, null, 0, -5, 12.5, "2600", {}]) {
      expect(orderInstallations([line("band", odd)])[0]!.amount).toBeNull();
    }
  });

  it("the customer's copy: id, name and installation, not the builder's state or the locks", () => {
    const sent = (pkg: unknown) =>
      publicOrderMetadata({ items: [{ metadata: { package: pkg, private: 1 } }] });
    const kept = (pkg: unknown) => ({ items: [{ metadata: { package: pkg } }] });
    const asked = { requested: [{ variant_id: "v", title: "Lock", quantity: 1 }] };
    const paid = { id: ID, label, install: "band", install_amount: 2600 };
    expect(sent({ ...line("band", 2600).metadata.package, ...asked })).toEqual(kept(paid));
    // An answer passes through more than once.
    expect(sent(paid)).toEqual(kept(paid));
    expect(sent(line("phone", 2600).metadata.package)).toEqual(
      kept({ id: ID, label, install: "phone", install_amount: null }),
    );
    expect(sent(line("self").metadata.package)).toEqual(kept({ id: ID }));
    expect(sent("text")).toEqual(kept(null));
  });
});
