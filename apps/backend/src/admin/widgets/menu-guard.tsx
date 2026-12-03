import { defineWidgetConfig } from "@medusajs/admin-sdk";
import { useEffect } from "react";
import { menuCss, usePermissions } from "../lib/permissions";

const STYLE_ID = "tn-menu-guard";

/**
 * Hides the menu links the signed-in role cannot open (#801). Drawn (as nothing) in the main
 * sidebar, the one place the dashboard lets an extension sit on every page. The rule goes into
 * <head>, so it also covers the Settings menu, which has no such place: there the links are
 * hidden once any main page has been open in this tab.
 */
const MenuGuard = () => {
  const { me } = usePermissions();
  const css = menuCss(me?.hidden_menu);
  useEffect(() => {
    let style = document.getElementById(STYLE_ID);
    if (!style) {
      style = document.createElement("style");
      style.id = STYLE_ID;
      document.head.appendChild(style);
    }
    style.textContent = css;
  }, [css]);
  return null;
};

export const config = defineWidgetConfig({ zone: "sidebar.settings.before" });

export default MenuGuard;
