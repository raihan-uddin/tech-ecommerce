import "server-only";
import { themeFrom, type AdminTheme } from "./theme-value.ts";

/** Values are baked by next.config.ts when CLIENT is set. Empty when it is not. */
export function loadAdminTheme(): AdminTheme {
  return themeFrom(
    process.env.TN_ADMIN_PALETTE ?? "",
    process.env.TN_ADMIN_APPEARANCE ?? "light",
    process.env.TN_ADMIN_CSS ?? "",
  );
}
