// Settings (issues 472, 478) on the fake API: the `business` and `builder` settings with the
// route table's rights (settingsRead / settingsWrite) and a few of the schema's checks.
// `/fake/settings {touchBuilder, businessInvalid}` changes the rules meanwhile, or refuses the
// next business save as the server's schema would; `GET /fake/settings` shows what is stored.

const freshBusiness = () => ({
  trading_name: { en: "Demo Shop", bn: "ডেমো শপ" },
  legal_name: "Demo Shop Ltd",
  short_name: "Demo",
  tagline: { en: "Cameras for every home", bn: "" },
  about: { en: "", bn: "" },
  hotline: "01712345678",
  phones: [{ label: "sales", number: "01812345678" }],
  whatsapp: null,
  emails: { info: "info@example.test", sales: null, support: null },
  domain: "example.test",
  legal: { trade_licence: "TRAD/123", tin: null, bin: null, dbid: null },
});

const freshBuilder = () => ({
  motion_multiplier: 3,
  installation: {
    pricing: "bands",
    bands: [
      { up_to: 15000, price: 1500 },
      { up_to: 30000, price: 2000 },
    ],
    above_15ft_per_camera: 300,
  },
});

let business = freshBusiness();
let builder = freshBuilder();
let businessInvalid = false;

export function resetSettings() {
  business = freshBusiness();
  builder = freshBuilder();
  businessInvalid = false;
}

export const settingsState = () => ({ business, builder });

export function setSettingsFake(body) {
  if (body.touchBuilder) builder = { ...builder, motion_multiplier: builder.motion_multiplier + 1 };
  if ("businessInvalid" in body) businessInvalid = !!body.businessInvalid;
  if (body.builderUnset) builder = null;
}

const MOBILE = /^(?:\+?880|0)1[3-9]\d{8}$/;
const forbidden = [403, { type: "not_allowed", message: "Your role does not allow this." }];

export function settingsRoute(req, url, body, me) {
  const has = (...rights) => rights.some((r) => me.permissions.includes(r));
  const path = url.pathname;
  if (path === "/admin/settings/business") {
    if (req.method === "GET") {
      return has("settings.view", "content.publish")
        ? [200, { key: "business", value: business }]
        : forbidden;
    }
    if (req.method === "POST") {
      if (!has("settings.edit")) return forbidden;
      const value = body?.value;
      if (businessInvalid || !MOBILE.test(String(value?.hotline ?? "").replace(/[\s-]/g, ""))) {
        businessInvalid = false;
        return [
          400,
          { type: "invalid_data", message: "hotline: BD mobile number like 01XXXXXXXXX" },
        ];
      }
      business = value;
      return [200, { key: "business", value }];
    }
  }
  if (path === "/admin/settings/builder") {
    if (req.method === "GET") {
      return has("settings.view", "builder.edit")
        ? [200, { key: "builder", value: builder }]
        : forbidden;
    }
    if (req.method === "POST") {
      if (!has("builder.edit")) return forbidden;
      if (JSON.stringify(body?.base ?? null) !== JSON.stringify(builder)) {
        return [409, { type: "conflict", message: "The setting has changed since." }];
      }
      const bands = body.value?.installation?.bands ?? [];
      if (!bands.length || bands.some((b, i) => i > 0 && !(b.up_to > bands[i - 1].up_to))) {
        return [
          400,
          {
            type: "invalid_data",
            message: "installation.bands: each band must end above the one before it",
          },
        ];
      }
      builder = body.value;
      return [200, { key: "builder", value: builder }];
    }
  }
  if (path === "/admin/builder/status" && req.method === "GET") {
    return has("settings.view", "builder.edit")
      ? [
          200,
          {
            customer_builder: true,
            installation_pricing: "phone",
            security_builder: false,
            door_products: false,
          },
        ]
      : forbidden;
  }
  return null;
}
