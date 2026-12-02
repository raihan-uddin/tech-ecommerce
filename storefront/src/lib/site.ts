// White-label store config. In production this comes from the tenant record (per domain).
export const site = {
  name: "Arvex Technologies",
  shortName: "Arvex",
  url: process.env.SITE_URL ?? "http://localhost:3000",
  phone: "+8801609254301",
  phoneDisplay: "01609-254301",
  email: "info@arvextech.com",
  address: {
    street: "583 Anamika Concorde, 1st floor, Shop 202",
    locality: "Dhaka",
    country: "BD",
  },
  tagline: "Bulk stock, retail prices · Courier across Bangladesh",
  logo: "/brand/arvex-logo.svg",
  logoDark: "/brand/arvex-logo-dark.svg",
};
