import { defineWidgetConfig } from "@medusajs/admin-sdk";
import { Heading, Text } from "@medusajs/ui";
import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";

type Brand = {
  name: string | null;
  logo_url: string | null;
  logo_dark_url?: string | null;
  password_min_length?: number;
};

// The login page (zone login.before) shows the shop, not Medusa: its logo and name from
// GET /admin/login-brand (public: only what the shop shows on every page). Medusa's own logo
// and "Welcome to Medusa" heading are the first two children of the login column; the rule
// below hides them only on a page that holds this widget. Before sign-in the staff member's
// language is unknown, so the lines are in English and Bangla.
// The invite and reset pages have no zone of their own: the dashboard patch draws this one there,
// in place of Medusa's logo and "Welcome to Medusa" (issue 2137). There it also says the rule
// for the new password.
// Medusa's dark theme sets class "dark" on <html>: show the logo drawn for dark backgrounds
// there, so a dark wordmark never sits on the dark login page.
const HIDE_MEDUSA = `div:has(> div > [data-login-brand]) > :nth-child(1),
div:has(> div > [data-login-brand]) > :nth-child(2) { display: none; }`;
const LOGO_BY_THEME = `html.dark [data-logo="light"], html:not(.dark) [data-logo="dark"] { display: none; }`;

const LINES = {
  "/login": { en: "Staff sign-in", bn: "স্টাফ লগইন" },
  "/invite": { en: "Create your staff account", bn: "স্টাফ অ্যাকাউন্ট তৈরি করুন" },
  "/reset-password": { en: "Reset your password", bn: "পাসওয়ার্ড রিসেট করুন" },
};
type Page = keyof typeof LINES;

const PasswordRule = ({ min, reset }: { min: number; reset: boolean }) => (
  <Text size="small" className="text-ui-fg-subtle">
    Password: at least {min} characters, and not a common one.
    {reset && " Not one you used recently."}
    <br />
    <span lang="bn">
      পাসওয়ার্ড: অন্তত {min} অক্ষর, খুব প্রচলিত কোনো পাসওয়ার্ড নয়।
      {reset && " সম্প্রতি ব্যবহার করা কোনো পাসওয়ার্ডও নয়।"}
    </span>
  </Text>
);

const LoginBrandWidget = () => {
  const { pathname, search } = useLocation();
  const page = (Object.keys(LINES) as Page[]).find((p) => pathname.startsWith(p)) ?? "/login";
  // Both pages ask for a new password only when their link's token is there.
  const setsPassword = page !== "/login" && new URLSearchParams(search).has("token");
  const [brand, setBrand] = useState<Brand | null>(null);
  useEffect(() => {
    let live = true;
    fetch("/admin/login-brand", { credentials: "same-origin" })
      .then((r) => (r.ok ? (r.json() as Promise<Brand>) : null))
      .then((b) => live && setBrand(b))
      .catch(() => live && setBrand(null));
    return () => {
      live = false;
    };
  }, []);
  // If the dark file is missing, fall back to the one logo in both themes.
  const [darkFailed, setDarkFailed] = useState(false);
  const darkUrl = darkFailed ? null : (brand?.logo_dark_url ?? null);
  const name = brand?.name ?? "";
  return (
    <div data-login-brand className="mb-2 flex flex-col items-center gap-y-3 text-center">
      <style>{(page === "/login" ? HIDE_MEDUSA : "") + LOGO_BY_THEME}</style>
      {brand?.logo_url ? (
        <img
          data-logo={darkUrl ? "light" : undefined}
          src={brand.logo_url}
          alt={name}
          className="h-10 w-auto max-w-[220px] object-contain"
        />
      ) : null}
      {brand?.logo_url && darkUrl ? (
        <img
          data-logo="dark"
          src={darkUrl}
          onError={() => setDarkFailed(true)}
          alt={name}
          className="h-10 w-auto max-w-[220px] object-contain"
        />
      ) : null}
      <div className="flex flex-col gap-y-1">
        <Heading>{name ? `${name} admin` : "Shop admin"}</Heading>
        <Text size="small" className="text-ui-fg-subtle">
          {LINES[page].en} · <span lang="bn">{LINES[page].bn}</span>
        </Text>
        {setsPassword && brand?.password_min_length ? (
          <PasswordRule min={brand.password_min_length} reset={page === "/reset-password"} />
        ) : null}
      </div>
    </div>
  );
};

export const config = defineWidgetConfig({ zone: "login.before" });

export default LoginBrandWidget;
