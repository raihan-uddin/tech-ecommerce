import { defineWidgetConfig } from "@medusajs/admin-sdk";
import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { menuCss, settingsLanding, usePermissions } from "../lib/permissions";

const STYLE_ID = "tn-menu-guard";
const SETTINGS_LINK = 'a[href="/app/settings"]';

/**
 * Hides the menu links the signed-in role cannot open (#801). Drawn (as nothing) in the main
 * sidebar, the one place the dashboard lets an extension sit on every page. The rule goes into
 * <head>, so it also covers the Settings menu, which has no such place: there the links are
 * hidden once any main page has been open in this tab. Also sends the "Settings" link to a page
 * the role can open.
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
  // The "Settings" link (#822): a role that cannot read the Store page is sent to a settings
  // page it can open. The listener sits on the document, before the dashboard's own click
  // handling, because the link itself is not ours to change.
  const navigate = useNavigate();
  const landing = settingsLanding(me?.hidden_menu);
  useEffect(() => {
    if (!landing) return;
    const onClick = (e: MouseEvent) => {
      if (!(e.target as Element | null)?.closest?.(SETTINGS_LINK)) return;
      e.preventDefault();
      e.stopPropagation();
      navigate(landing);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [landing, navigate]);
  return null;
};

export const config = defineWidgetConfig({ zone: "sidebar.settings.before" });

export default MenuGuard;
