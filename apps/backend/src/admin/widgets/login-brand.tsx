import { defineWidgetConfig } from "@medusajs/admin-sdk";
import { Heading, Text } from "@medusajs/ui";
import { useEffect, useState } from "react";

type Brand = { name: string | null; logo_url: string | null; logo_dark_url?: string | null };

// The login page (zone login.before) shows the shop, not Medusa: its logo and name from
// GET /admin/login-brand (public: only what the shop shows on every page). Medusa's own logo
// and "Welcome to Medusa" heading are the first two children of the login column; the rule
// below hides them only on a page that holds this widget. Before sign-in the staff member's
// language is unknown, so the lines are in English and Bangla.
// Medusa's dark theme sets class "dark" on <html>: show the logo drawn for dark backgrounds
// there, so a dark wordmark never sits on the dark login page.
const HIDE_MEDUSA = `div:has(> div > [data-login-brand]) > :nth-child(1),
div:has(> div > [data-login-brand]) > :nth-child(2) { display: none; }
html.dark [data-logo="light"], html:not(.dark) [data-logo="dark"] { display: none; }`;

const LoginBrandWidget = () => {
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
      <style>{HIDE_MEDUSA}</style>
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
          Staff sign-in · <span lang="bn">স্টাফ সাইন-ইন</span>
        </Text>
      </div>
    </div>
  );
};

export const config = defineWidgetConfig({ zone: "login.before" });

export default LoginBrandWidget;
