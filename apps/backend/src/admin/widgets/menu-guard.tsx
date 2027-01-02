import { defineWidgetConfig } from "@medusajs/admin-sdk";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  addGroupsRedirect,
  CUSTOMER_GROUPS_CSS,
  EDIT_PRICES_CSS,
  editPricesRedirect,
  inviteRedirect,
  menuCss,
  myPermissions,
  NEVER_OFFERED_MENU,
  settingsLanding,
  settingsRedirect,
  startRedirect,
  twoFactorRedirect,
  usePermissions,
} from "../lib/permissions";
import { noticeOf } from "../lib/margin-refusal";
import { errorText, isShopTextRefusal, isTaxRefusal, isTwoFactorRefusal } from "../lib/sdk";

const STYLE_ID = "tn-menu-guard";
const SETTINGS_LINK = 'a[href="/app/settings"]';

/**
 * Hides the menu links the signed-in role cannot open (#801). Drawn (as nothing) in the top bar,
 * the one place the dashboard lets an extension sit on every page, Settings included (the main
 * sidebar's zones do not mount there). Also hides Medusa Cloud's "Announcements" link for every
 * role, and sends the "Settings" link and a direct load of it to a page the role can open (#854).
 * And takes someone who still has to set up two-factor authentication to their profile (issue 289).
 */
const MenuGuard = () => {
  const { me, can } = usePermissions();
  const noPrices = !!me && !can("prices.edit");
  const notOwner = !!me && me.role !== "owner";
  const css =
    menuCss([...(me?.hidden_menu ?? []), ...NEVER_OFFERED_MENU]) +
    (noPrices ? EDIT_PRICES_CSS : "") +
    (notOwner ? CUSTOMER_GROUPS_CSS : "");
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
  // A direct load of Settings (hard reload, bookmark) never meets the click listener above: send
  // it to the same page, replacing the history entry so Back does not return to "Access Denied".
  // The same for Orders, where the dashboard starts everybody after sign-in, and for Medusa's own
  // invite page, which makes invites without a role (Roles & staff invites instead).
  const { pathname } = useLocation();
  const redirect =
    twoFactorRedirect(pathname, me) ??
    inviteRedirect(pathname) ??
    settingsRedirect(pathname, me?.hidden_menu) ??
    startRedirect(pathname, me?.hidden_menu) ??
    (noPrices ? editPricesRedirect(pathname) : null) ??
    (notOwner ? addGroupsRedirect(pathname) : null);
  useEffect(() => {
    if (redirect) navigate(redirect, { replace: true });
  }, [pathname, redirect, navigate]);
  // The requirement can start while someone is at work: the first refusal asks "who am I?" again.
  const queries = useQueryClient();
  useEffect(
    () =>
      queries.getQueryCache().subscribe((event) => {
        if (event.type !== "updated" || event.action.type !== "error") return;
        if (!isTwoFactorRefusal(event.action.error)) return;
        void queries.invalidateQueries({ queryKey: myPermissions.queryKey });
      }),
    [queries],
  );
  // Medusa's region and store forms: why the VAT values or the name in them were refused.
  useEffect(
    () =>
      queries.getMutationCache().subscribe((event) => {
        if (event.type !== "updated" || event.action.type !== "error") return;
        if (isTaxRefusal(event.action.error))
          noticeOf(queries, errorText(event.action.error), "tax-refusal");
        // Our own settings page says it itself.
        if (pathname.startsWith("/settings/store") && isShopTextRefusal(event.action.error))
          noticeOf(queries, errorText(event.action.error), "shop-name-refusal");
      }),
    [queries, pathname],
  );
  return null;
};

export const config = defineWidgetConfig({ zone: "topbar" });

export default MenuGuard;
