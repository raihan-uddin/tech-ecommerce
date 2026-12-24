import { packageInstallations } from "../package-installation";

// What staff read about the installation of an order's packages (issue 2106).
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

describe("installation of an order's packages, for staff (issue 2106)", () => {
  it("the amount, or how it is priced, once per package", () => {
    const other = "pkg_fedcba9876543210";
    const list = packageInstallations([
      line("band", 2600),
      line("band", 2600),
      line("phone", null, other),
    ]);
    expect(list.map((p) => [p.id, p.name.bn, p.text.en])).toEqual([
      [ID, label.bn, "Customer pays at installation: ৳2,600"],
      [other, label.bn, "Price still to be confirmed over the phone"],
    ]);
  });

  it("an order from before the amount was kept: not known; no package, nothing", () => {
    expect(packageInstallations([line("band")]).map((p) => p.text.en)).toEqual([
      "Not known: the shop did not save this yet when the order was placed",
    ]);
    expect(packageInstallations([{ metadata: null }])).toEqual([]);
    expect(packageInstallations(null)).toEqual([]);
  });
});
