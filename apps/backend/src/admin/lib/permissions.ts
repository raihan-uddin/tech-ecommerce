import { queryOptions, useQuery, type QueryClient } from "@tanstack/react-query";
import { apiGet } from "./sdk";

export type MyPermissions = {
  role: string | null;
  permissions: string[];
  /** Menu links this role cannot open; missing from a server older than this screen. */
  hidden_menu?: string[];
  /** What they still have to do before anything else: two-factor authentication (issue 289). */
  two_factor?: "setup" | "sign_in" | null;
  /** When the support access of a Developer account ends (issue 291); null for everyone else. */
  support_ends_at?: string | null;
  /** The new admin, for links to it (issue 384); null while it is off or closed to this person. */
  new_admin?: { url: string; catalogue_modern: boolean } | null;
};

/** True when every key is granted. Hiding only: the server enforces every route (#284). */
export function hasAll(me: MyPermissions | undefined, ...keys: string[]): boolean {
  if (!me) return false;
  const granted = new Set(me.permissions);
  return keys.every((k) => granted.has(k));
}

export function hasAny(me: MyPermissions | undefined, ...keys: string[]): boolean {
  return !!me && keys.some((k) => me.permissions.includes(k));
}

/**
 * CSS that hides the menu links a role cannot open (`hidden_menu`), so staff are not offered a
 * page that only says "no access". The dashboard has no setting for this, so the links are
 * matched by their address; with a nested menu the whole group goes with its parent link.
 */
export function menuCss(hidden: string[] | undefined): string {
  const safe = (hidden ?? []).filter((h) => /^\/[a-z0-9/-]+$/.test(h));
  if (!safe.length) return "";
  return (
    safe
      .flatMap((h) => {
        const a = `a[href="/app${h}"]`;
        // The dashboard draws each link as <div|li> → <div> → <a>.
        return [a, `:is(div, li):has(> div > ${a})`];
      })
      .join(",") + "{display:none!important}"
  );
}

/** Settings pages in the order we offer them; Profile is open to every staff member. */
const SETTINGS_PAGES = [
  "/settings/store",
  "/settings/business",
  "/settings/staff-roles",
  "/settings/activity-log",
];
const PROFILE_PAGE = "/settings/profile";

/**
 * Where the "Settings" link should take this role, or null to leave it alone. The dashboard
 * always opens Settings on the Store page, which answers "Access Denied" for a role that cannot
 * read it; those roles go to the first settings page of ours they can open, else their profile.
 */
export function settingsLanding(hidden: string[] | undefined): string | null {
  if (!hidden?.includes(SETTINGS_PAGES[0]!)) return null;
  return SETTINGS_PAGES.find((p) => !hidden.includes(p)) ?? PROFILE_PAGE;
}

/**
 * Where a direct load of `pathname` (a hard reload, a bookmark) should be sent instead, or null.
 * The Settings link and its first page both mean the Store page, which answers "Access Denied" for
 * a role that cannot read it, so those two addresses follow the same landing as the link (#854).
 * Only these two: any other settings page is a deliberate choice, and the server still decides.
 */
export function settingsRedirect(pathname: string, hidden: string[] | undefined): string | null {
  const path = pathname.replace(/\/+$/, "");
  if (path !== "/settings" && path !== "/settings/store") return null;
  return settingsLanding(hidden);
}

/**
 * Medusa's own "Invite user" page (Settings → Users → Invite) makes an invite without a role and
 * has no "Copy link". Inviting is done under Roles & staff, which picks the role and copies the
 * link when no email goes out (#2137). A direct load or the Users page's Invite button goes there.
 */
const STAFF_ROLES_PAGE = "/settings/staff-roles";
export const inviteRedirect = (pathname: string): string | null =>
  pathname.replace(/\/+$/, "") === "/settings/users/invite" ? STAFF_ROLES_PAGE : null;

/** Until two-factor authentication is done, the profile is the only page that works (issue 289). */
export function twoFactorRedirect(pathname: string, me: MyPermissions | undefined): string | null {
  return me?.two_factor && !pathname.startsWith(PROFILE_PAGE) ? PROFILE_PAGE : null;
}

/** The menu's main pages, in its order: where a role that may not see Orders starts. */
const START_PAGES = [
  "/products",
  "/inventory",
  "/customers",
  "/promotions",
  "/price-lists",
  "/demand",
  "/reviews",
];

/**
 * The dashboard starts everybody on Orders, which answers "Access Denied" for a role that cannot
 * read them (issue 2137): the first page of the menu this role can open instead, or null.
 */
export function startRedirect(pathname: string, hidden: string[] | undefined): string | null {
  if (pathname.replace(/\/+$/, "") !== "/orders" || !hidden?.includes("/orders")) return null;
  return START_PAGES.find((p) => !hidden.includes(p)) ?? PROFILE_PAGE;
}

/**
 * "Edit prices" of a product and of a variant (Medusa's own pages): only for a role that may save
 * prices. A direct load goes to the product or variant instead.
 */
export const EDIT_PRICES_CSS = 'a[href^="/app/products/"][href$="/prices"]{display:none!important}';
const EDIT_PRICES = /^(\/products\/[^/]+(?:\/variants\/[^/]+)?)\/prices\/*$/;
export const editPricesRedirect = (pathname: string): string | null =>
  EDIT_PRICES.exec(pathname)?.[1] ?? null;

/**
 * "Customer groups" on a customer's page (Medusa's own): only the Owner changes them, so everyone
 * else gets the list without Add, the tick boxes and the row menu (Edit, Remove). A direct load of
 * the Add page goes to the customer instead.
 */
const ADD_GROUPS_LINK = 'a[href^="/app/customers/"][href$="/add-customer-groups"]';
const GROUPS_CARD = `div:has(> div > ${ADD_GROUPS_LINK})`;
export const CUSTOMER_GROUPS_CSS = `:is(${ADD_GROUPS_LINK},${GROUPS_CARD} [role="checkbox"],${GROUPS_CARD} tbody td:last-child button){display:none!important}`;
const ADD_GROUPS = /^(\/customers\/[^/]+)\/add-customer-groups\/*$/;
export const addGroupsRedirect = (pathname: string): string | null =>
  ADD_GROUPS.exec(pathname)?.[1] ?? null;

/**
 * Menu links nobody on a self-hosted installation can use: "Announcements" belongs to Medusa
 * Cloud (#854). Hidden for every role, on top of the role's own `hidden_menu`.
 */
export const NEVER_OFFERED_MENU = ["/settings/announcements"];

/** The signal ends a question nobody waits for any more, so a hanging server collects none. */
export const myPermissions = queryOptions({
  queryKey: ["me-permissions"],
  queryFn: ({ signal }) => apiGet<MyPermissions>("/admin/me/permissions", undefined, signal),
  staleTime: 60_000,
});

/**
 * Asks "who am I?" again every `everyMs` until there is an answer, also when the last question
 * still hangs: that one is ended first. Returns the function that stops it.
 */
export function askWhoAgain(queries: QueryClient, everyMs: number): () => void {
  const query = { queryKey: myPermissions.queryKey };
  const timer = setInterval(() => {
    if (queries.getQueryData(myPermissions.queryKey)) return clearInterval(timer);
    void queries.cancelQueries(query).then(() => queries.refetchQueries(query));
  }, everyMs);
  return () => clearInterval(timer);
}

/** The signed-in staff member's role and keys (`GET /admin/me/permissions`). */
export function usePermissions() {
  const { data, isLoading } = useQuery(myPermissions);
  return {
    me: data,
    isLoading,
    can: (...keys: string[]) => hasAll(data, ...keys),
    canAny: (...keys: string[]) => hasAny(data, ...keys),
  };
}
