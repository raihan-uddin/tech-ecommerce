import { ButtonLink, cx } from "@technova/ui";
import type { Locale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { href } from "../../lib/catalog/categories.ts";
import { routes } from "../../lib/routes.ts";

// "Continue with Google" and "Continue with Facebook" (#920, Figma social 252:48140) at the top
// of the sign-in and create-account pages, under the intro and above the form, then an "or"
// divider. Each button follows its brand's rules with an inline SVG mark and no provider script:
// Google, a light button with a grey border and the four-colour "G"; Facebook (Meta), the blue
// button with the white "f". Plain links: the redirect to the provider is a navigation, so no
// script, frame or CSP change is needed. Nothing renders when neither provider is configured.

// Google's "G" mark colours: a brand mark, the same for every client and theme.
const RED = "#EA4335"; // tn-allow-hardcoded: Google brand mark
const BLUE = "#4285F4"; // tn-allow-hardcoded: Google brand mark
const YELLOW = "#FBBC05"; // tn-allow-hardcoded: Google brand mark
const GREEN = "#34A853"; // tn-allow-hardcoded: Google brand mark

// Meta's "Continue with Facebook" button: Facebook blue with white text and mark.
const FACEBOOK_BUTTON = "bg-[#1877F2] text-[#FFFFFF]"; // tn-allow-hardcoded: Meta brand button
const WHITE = "#FFFFFF"; // tn-allow-hardcoded: Meta brand mark

function FacebookMark() {
  return (
    <svg aria-hidden width="20" height="20" viewBox="0 0 24 24" className="shrink-0">
      <path
        fill={WHITE}
        d="M24 12.073C24 5.405 18.627 0 12 0S0 5.405 0 12.073C0 18.1 4.388 23.094 10.125 24v-8.437H7.078v-3.49h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.49h-2.796V24C19.612 23.094 24 18.1 24 12.073z"
      />
    </svg>
  );
}

function GoogleMark() {
  return (
    <svg aria-hidden width="20" height="20" viewBox="0 0 48 48" className="shrink-0">
      <path
        fill={RED}
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill={BLUE}
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill={YELLOW}
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill={GREEN}
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}

export async function SocialSignIn({
  locale,
  next,
  google,
  facebook,
}: {
  locale: Locale;
  /** Same-site path to land on after signing in (already checked with safeNext). */
  next: string;
  google: boolean;
  facebook: boolean;
}) {
  if (!google && !facebook) return null;
  const t = await getTranslations({ locale, namespace: "auth" });
  const link = (path: string) => (c: React.ReactNode) => (
    <a href={href(path, locale)} target="_blank" className="underline">
      {c}
    </a>
  );
  const to = (path: string) => `${href(path, locale)}?next=${encodeURIComponent(next)}`;
  return (
    <div className="flex flex-col gap-3">
      {google ? (
        <ButtonLink
          href={to(routes.googleSignIn)}
          variant="secondary"
          size="xl"
          block
          icon={<GoogleMark />}
          className="gap-3 font-medium"
        >
          {t("continueWithGoogle")}
        </ButtonLink>
      ) : null}
      {facebook ? (
        <a
          href={to(routes.facebookSignIn)}
          className={cx(
            "inline-flex min-h-14 w-full items-center justify-center gap-3 rounded-tile px-6 text-body-lg font-medium hover:brightness-95",
            "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
            FACEBOOK_BUTTON,
          )}
        >
          <FacebookMark />
          {t("continueWithFacebook")}
        </a>
      ) : null}
      <p className="text-caption text-fg-secondary">
        {t.rich("socialTerms", { terms: link(routes.terms), privacy: link(routes.privacy) })}
      </p>
      {/* "or", then the mobile-number form below. */}
      <div className="flex items-center gap-3 text-caption text-fg-muted">
        <span aria-hidden className="h-px flex-1 bg-line-default" />
        {t("orContinue")}
        <span aria-hidden className="h-px flex-1 bg-line-default" />
      </div>
    </div>
  );
}
