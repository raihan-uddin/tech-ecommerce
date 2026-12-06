/**
 * The shared settings schemas from `@technova/clients/settings` (TypeScript ESM, loaded by Node's
 * type stripping at runtime and by Jest's transform in tests). Required by a non-literal
 * specifier so tsc does not pull the package into the backend's CommonJS program; the types
 * below are the part the backend uses.
 */
export const SETTING_KEYS = [
  "business",
  "stock",
  "demand",
  "checkout",
  "tax",
  "delivery",
  "order_alerts",
  "couriers",
  "theme",
] as const;
export type SettingKey = (typeof SETTING_KEYS)[number];

type Validation = { ok: true; value: Record<string, unknown> } | { ok: false; error: string };

type SettingsPackage = {
  validateSetting(key: string, value: unknown): Validation;
  defaultSettings(client: unknown): Record<SettingKey, Record<string, unknown>>;
  COURIER_SLUGS: readonly string[];
  defaultTheme(client: unknown): Record<string, unknown>;
};

const specifier: string = "@technova/clients/settings";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const pkg = require(specifier) as SettingsPackage;

export const validateSetting = pkg.validateSetting;
export const defaultSettings = pkg.defaultSettings;
/** Couriers with a tracking URL template (#684); the shipment form adds "other". */
export const COURIER_SLUGS = pkg.COURIER_SLUGS;

export const defaultTheme = pkg.defaultTheme;

export const isSettingKey = (k: string): k is SettingKey =>
  (SETTING_KEYS as readonly string[]).includes(k);
